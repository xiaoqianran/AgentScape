// Node host only. Never expose the interpreter, Modal profile or deployment to a world.
import {spawn} from 'node:child_process';
import {isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

const bridge = fileURLToPath(new URL('../../runtimes/modal/bridge.py', import.meta.url));
const name = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const maxRequest = 8 * 1024 * 1024, maxReply = 256 * 1024;
const maxAudioChars = 4 * Math.ceil((60 * 16000 * 2 + 65536) / 3); // upstream WAV limit
const questionKeys = new Set(['task','question_id','question','criteria','audio_roles','score_values']);
const fault = code => Object.assign(new Error(code), {code});

function encode(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 2)
    throw new RangeError('Expected 1–2 Jev decisions');
  for (const item of items) {
    const r = item?.request, a = item?.audio;
    if (!r || typeof r !== 'object' || Object.keys(item).some(k => k !== 'request' && k !== 'audio')
        || Object.keys(r).some(k => !questionKeys.has(k)) || !['choice','noul','score'].includes(r.task)
        || !r.question_id || typeof r.question_id !== 'string' || !r.question || typeof r.question !== 'string'
        || !Array.isArray(a) || a.length < 1 || a.length > 2
        || Buffer.byteLength(JSON.stringify(r)) > 32768
        || a.some(s => typeof s !== 'string' || !s.startsWith('UklGR') || s.length > maxAudioChars || s.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(s)))
      throw new TypeError('Invalid Jev wire item');
  }
  const body = JSON.stringify(items) + '\n';
  if (Buffer.byteLength(body) > maxRequest) throw new RangeError('Jev batch exceeds transport limit');
  return body;
}

// launch is injectable only at trusted host construction, never through a request.
export function createModalJevProvider({python, appName='020-qwen-audio-jev', className='Decision',
  timeoutMs=1800000}={}, launch=spawn) {
  if (typeof python !== 'string' || !isAbsolute(python) || !name.test(appName) || !name.test(className)
      || typeof appName !== 'string' || typeof className !== 'string'
      || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 3600000)
    throw new TypeError('Expected a trusted absolute Python path, deployment names and a bounded timeout');
  let child, pending, buffered = Buffer.alloc(0), closed = false;

  function finish(error, result) {
    const p = pending;
    pending = undefined;
    if (!p) return;
    clearTimeout(p.timer);
    p.signal?.removeEventListener('abort', p.abort);
    if (error) p.reject(error); else p.resolve(result);
  }
  function stop(code) {
    closed = true;
    finish(fault(code));
    if (child && !child.killed) child.kill();
    buffered = Buffer.alloc(0);
  }
  function receive(chunk) {
    if (closed) return;
    if (!pending || buffered.length + chunk.length > maxReply) return stop('JEV_PROTOCOL_ERROR');
    buffered = Buffer.concat([buffered, chunk]);
    const end = buffered.indexOf(10);
    if (end < 0) return;
    if (end !== buffered.length-1) return stop('JEV_PROTOCOL_ERROR');
    try {
      const reply = JSON.parse(buffered.toString('utf8'));
      buffered = Buffer.alloc(0);
      if (reply.error === 'REMOTE_FAILED') return finish(fault('JEV_REMOTE_FAILED'));
      const results = reply.result?.results;
      if (!Array.isArray(results) || results.length !== pending.count ||
          results.some(r => typeof r?.model !== 'string' || !r.answers || typeof r.answers !== 'object' || Array.isArray(r.answers)))
        return stop('JEV_PROTOCOL_ERROR');
      finish(null, reply.result);
    } catch { stop('JEV_PROTOCOL_ERROR'); }
  }
  function start() {
    child = launch(python, ['-I','-B','-u',bridge,appName,'--jev',className],
      {stdio:['pipe','pipe','ignore'], windowsHide:true, shell:false});
    child.stdout.on('data', receive);
    child.stdin.on('error', () => stop('JEV_BRIDGE_UNAVAILABLE'));
    child.on('error', () => stop('JEV_BRIDGE_UNAVAILABLE'));
    child.on('close', () => stop('JEV_BRIDGE_UNAVAILABLE'));
  }
  return {
    async decide(items, {signal}={}) {
      if (closed) throw fault('JEV_CLOSED');
      if (signal?.aborted) throw fault('JEV_ABORTED');
      if (pending) throw fault('JEV_BUSY');
      const body = encode(items);
      if (!child) start();
      return new Promise((resolve,reject) => {
        // A local abort does not cancel a possibly dispatched cloud call. Drain it
        // before reusing this lane; do not replay or spawn a duplicate worker.
        const abort = () => reject(fault('JEV_ABORTED'));
        const timer = setTimeout(() => stop('JEV_TIMEOUT'), timeoutMs);
        pending = {resolve,reject,signal,abort,timer,count:items.length};
        signal?.addEventListener('abort', abort, {once:true});
        child.stdin.write(body, 'utf8');
      });
    },
    close() { stop('JEV_CLOSED'); },
  };
}
