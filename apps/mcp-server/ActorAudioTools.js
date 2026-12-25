import { randomUUID } from 'node:crypto';
import { z } from 'zod/v4';

const tools = { classify: 'choice', verify: 'noul', score: 'score' };
const sources = new Set(['environment', 'player-upload', 'tv-media', 'tts-candidate']);
const maxClipBytes = 60 * 16000 * 2 + 65536;
const maxStoredBytes = 8 * maxClipBytes;
const maxClips = 32;
const maxTtlMs = 120_000;
const fail = code => Object.assign(new Error(code), { code });
const publicCodes = new Set([
  'AUDIO_ROLE_UNAVAILABLE','AUDIO_CLIP_UNAVAILABLE','AUDIO_ABORTED','AUDIO_TIMEOUT',
  'AUDIO_QUEUE_FULL','AUDIO_INVALID_REQUEST','AUDIO_INVALID_RESPONSE','AUDIO_PROVIDER_FAILED',
]);
const nonempty = max => z.string().min(1).max(max).refine(value => value.trim().length > 0);
const text = nonempty(512);
const label = nonempty(128);
const choice = z.union([
  z.array(label).min(2).max(64),
  z.array(z.object({ name:label, description:text.nullable() }).strict()).min(2).max(64),
  z.record(label,text.nullable()), // Core validates count, ordering and distinct choices.
]);
const levels = z.array(text).min(2).max(10);
const clipIds = z.array(z.uuid()).min(1).max(2);
const common = {
  clipIds, questionId:nonempty(128).optional(), question:nonempty(4096),
  audioRoles:z.array(z.enum(['input','reference','comparison'])).min(1).max(2).optional(),
};
const specs = {
  classify: {
    description:'Classify only host-authorized audio clips. Returns candidate probabilities, not physical source location.',
    schema:z.object({ ...common, criteria:choice }).strict(),
  },
  verify: {
    description:'Estimate a yes/no proposition about host-authorized clips; not identity proof or authorization.',
    schema:z.object({ ...common, criteria:z.union([
      z.tuple([z.literal(0),z.literal(1)]), z.object({ true:text,false:text }).strict(),
    ]).optional() }).strict(),
  },
  score: {
    description:'Rate host-authorized audio on explicitly ordered levels; not a transcript or action.',
    schema:z.object({ ...common, criteria:levels, scoreValues:z.array(z.number()).min(2).max(10).optional() }).strict(),
  },
};
const probability = v => Number.isFinite(v) && v >= 0 && v <= 1;

function answerFor(result, method, request) {
  const { model, answers } = result ?? {};
  const { questionId, criteria, scoreValues } = request;
  const a = answers && Object.hasOwn(answers,questionId) && answers[questionId];
  if (typeof model !== 'string' || !/^[\w.-]+(?:\/[\w.-]+)?$/.test(model) || model.length > 160 ||
      !a || a.type !== tools[method]) throw fail('AUDIO_INVALID_RESPONSE');
  if (method === 'verify') {
    if (!probability(a.noul)) throw fail('AUDIO_INVALID_RESPONSE');
    return { model, answers:{ [questionId]:{ type:a.type,noul:a.noul } } };
  }
  const labels = method === 'score' ? criteria.map((_,i)=>String(i)) : Array.isArray(criteria) ?
    criteria.map(entry=>typeof entry==='string'?entry:entry.name) : Object.keys(criteria);
  if (!a.probabilities || Object.keys(a.probabilities).length!==labels.length ||
      !labels.every(id=>Object.hasOwn(a.probabilities,id)&&probability(a.probabilities[id]))) {
    throw fail('AUDIO_INVALID_RESPONSE');
  }
  const probabilities = Object.fromEntries(labels.map(id=>[id,a.probabilities[id]]));
  if (Math.abs(Object.values(probabilities).reduce((a,b)=>a+b,0)-1)>1e-5) throw fail('AUDIO_INVALID_RESPONSE');
  const answer = { type:a.type, probabilities };
  if (method === 'classify') {
    if (typeof a.choice!=='string' || !Object.hasOwn(probabilities,a.choice)) throw fail('AUDIO_INVALID_RESPONSE');
    answer.choice = a.choice;
  } else {
    if (!Number.isFinite(a.score) || a.score < 0 || a.score > labels.length-1 ||
        (scoreValues && !Number.isFinite(a.mapped_score))) throw fail('AUDIO_INVALID_RESPONSE');
    answer.score=a.score;
    answer.legend=Object.fromEntries(labels.map((id,i)=>[id,criteria[i]]));
    if (scoreValues) answer.mapped_score=a.mapped_score;
  }
  return { model, answers:{ [questionId]:answer } };
}

async function abortable(signal, operation) {
  signal.throwIfAborted();
  let onAbort;
  const pending = new Promise((_,reject)=>{
    onAbort=()=>reject(signal.reason);
    signal.addEventListener('abort',onAbort,{ once:true });
  });
  try { return await Promise.race([pending,operation()]); }
  finally { signal.removeEventListener('abort',onAbort); }
}

/** Trust boundary: only the host can admit clips, for exact live actor handles. */
export function createActorAudioTools({ roles, client, now=Date.now }) {
  if (typeof roles?.active!=='function' || !Object.keys(tools).every(name=>typeof client?.[name]==='function')) {
    throw new TypeError('ACTOR_AUDIO_CONFIGURATION_INVALID');
  }
  const entries = new Map();
  let storedBytes=0,closed=false;
  const active = binding => !closed && roles.active(binding);
  function remove(id) {
    const entry=entries.get(id);
    if (!entry) return false;
    entries.delete(id);
    storedBytes-=entry.wav.byteLength;
    clearTimeout(entry.timer);
    entry.controller.abort(fail('AUDIO_CLIP_UNAVAILABLE'));
    return true;
  }
  function prune() {
    for (const [id,entry] of entries) if (!active(entry.binding)||entry.expiresAt<=now()) remove(id);
  }
  function provide(binding,{ wav,source,ttlMs=30_000 }={}) {
    if (!active(binding)) throw fail('AUDIO_ROLE_UNAVAILABLE');
    if (!(wav instanceof Uint8Array) || wav.byteLength<44 || wav.byteLength>maxClipBytes ||
        !sources.has(source) || !Number.isSafeInteger(ttlMs) || ttlMs<1 || ttlMs>maxTtlMs) {
      throw fail('AUDIO_INVALID_CLIP');
    }
    prune();
    if (entries.size>=maxClips || storedBytes+wav.byteLength>maxStoredBytes) throw fail('AUDIO_CLIP_LIMIT');
    const clipId=randomUUID(),registeredAt=now(),expiresAt=registeredAt+ttlMs;
    const timer=setTimeout(()=>remove(clipId),ttlMs);
    timer.unref();
    const evidence=Object.freeze({ clipId,source,registeredAt,expiresAt });
    entries.set(clipId,{ ...evidence,evidence,binding,timer,wav:Uint8Array.from(wav),controller:new AbortController() });
    storedBytes+=wav.byteLength;
    return evidence;
  }

  async function decide(binding,method,args,callerSignal) {
    if (!active(binding)) throw fail('AUDIO_ROLE_UNAVAILABLE');
    if (callerSignal?.aborted) throw fail('AUDIO_ABORTED');
    prune();
    const { clipIds:ids,questionId='q1',...parameters } = args;
    const clips=ids.map(id=>entries.get(id));
    if (clips.some(clip=>clip?.binding!==binding)) throw fail('AUDIO_CLIP_UNAVAILABLE');
    if (parameters.audioRoles && parameters.audioRoles.length!==clips.length) throw fail('AUDIO_INVALID_REQUEST');
    const guard=new AbortController();
    const signal=AbortSignal.any([
      guard.signal,...clips.map(c=>c.controller.signal),...(callerSignal?[callerSignal]:[]),
    ]);
    // Actor roles can be revoked by the existing MCP server at any time. Do not wait
    // for a backend reply to stop waiting on an expired role or replaced world.
    const watch=setInterval(()=>{
      if (!active(binding)) guard.abort(fail('AUDIO_ROLE_UNAVAILABLE'));
      else if (clips.some(c=>c.expiresAt<=now())) guard.abort(fail('AUDIO_CLIP_UNAVAILABLE'));
    },100);
    watch.unref();
    try {
      const request={ ...parameters,questionId,audio:clips.map(c=>Uint8Array.from(c.wav)) };
      const result=await abortable(signal,()=>client[method](request,{ signal }));
      if (!active(binding)) throw fail('AUDIO_ROLE_UNAVAILABLE');
      if (clips.some(c=>entries.get(c.clipId)!==c || c.expiresAt<=now())) throw fail('AUDIO_CLIP_UNAVAILABLE');
      if (signal.aborted) throw fail('AUDIO_ABORTED');
      return { kind:'audio-decision',evidence:clips.map(c=>c.evidence),...answerFor(result,method,request) };
    } catch (error) {
      if (!active(binding)) throw fail('AUDIO_ROLE_UNAVAILABLE');
      if (callerSignal?.aborted) throw fail('AUDIO_ABORTED');
      if (publicCodes.has(signal.reason?.code)) throw signal.reason;
      throw error;
    } finally { clearInterval(watch); }
  }

  return Object.freeze({
    provide,
    revoke:(binding,id)=>entries.get(id)?.binding===binding && remove(id),
    register(server,binding,transportSignal) {
      prune();
      if (!active(binding)||![...entries.values()].some(entry=>entry.binding===binding)) return;
      for (const [method,{ description,schema }] of Object.entries(specs)) {
        server.registerTool('audio_'+method,{ description,inputSchema:schema,annotations:{ readOnlyHint:true } },async(args,context)=>{
          try {
            const requestSignal=context?.mcpReq?.signal;
            const callerSignal=transportSignal&&requestSignal?
              AbortSignal.any([transportSignal,requestSignal]):transportSignal??requestSignal;
            const result=await decide(binding,method,args,callerSignal);
            return { content:[{ type:'text',text:JSON.stringify(result) }] };
          } catch (error) {
            const code=publicCodes.has(error?.code)?error.code:'AUDIO_PROVIDER_FAILED';
            return { isError:true,content:[{ type:'text',text:JSON.stringify({ code }) }] };
          }
        });
      }
    },
    close() {
      closed=true;
      for (const id of entries.keys()) remove(id);
    },
  });
}
