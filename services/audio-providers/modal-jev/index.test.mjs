import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {createModalJevProvider} from './index.mjs';

const fixture = fileURLToPath(new URL('./fixtures/sdk_standin.py', import.meta.url));
const python = process.env.TEST_PYTHON;
const offline = {skip: !python && 'Set TEST_PYTHON to an absolute Python 3 path'};
const silence = 'UklGRiYAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQIAAAAAAA==';
const item = (question_id='q1') => ({request:{task:'noul',question_id,question:'Is this silence?'},audio:[silence]});
const standin = (exe,args,options) => {
  assert.deepEqual(args.slice(0,3), ['-I','-B','-u']);
  assert.equal(options.shell, false);
  return spawn(exe, [...args.slice(0,3),fixture,...args.slice(3)], options);
};

test('no process at construction; invalid/untrusted or aborted batch never launches', async () => {
  let launches = 0;
  assert.throws(() => createModalJevProvider({python:'untrusted/relative'}));
  assert.throws(() => createModalJevProvider({python:process.execPath,appName:'--foo'}));
  const p = createModalJevProvider({python:process.execPath}, () => { launches++; });
  await assert.rejects(p.decide([]));
  await assert.rejects(p.decide([item(),item(),item()]));
  await assert.rejects(p.decide([{...item(),appName:'override'}]));
  await assert.rejects(p.decide([{...item(),request:{...item().request,source_path:'/home/private'}}]));
  await assert.rejects(p.decide([item()],{signal:AbortSignal.abort()}), {code:'JEV_ABORTED'});
  p.close(); p.close();
  await assert.rejects(p.decide([item()]), {code:'JEV_CLOSED'});
  assert.equal(launches,0);
});

test('real Node → Python → private SDK protocol reuses one lookup and one persistent worker', offline, async t => {
  const p = createModalJevProvider({python}, standin); t.after(()=>p.close());
  const a = await p.decide([item('alice'),item('bob')]), b = await p.decide([item('carol')]);
  assert.equal(a.pid,b.pid); assert.equal(a.lookups,1); assert.equal(b.lookups,1); assert.equal(b.calls,2);
  assert.deepEqual(a.results.map(x=>Object.keys(x.answers)[0]),['alice','bob']);
  await assert.rejects(p.decide([item('fail')]), {code:'JEV_REMOTE_FAILED',message:'JEV_REMOTE_FAILED'});
  assert.equal((await p.decide([item()])).calls,4);
});

test('after local cancellation no retries or overlapping jobs; slot drains', offline, async t => {
  const p = createModalJevProvider({python},standin); t.after(()=>p.close());
  await p.decide([item()]);
  const controller = new AbortController(), job = p.decide([item('wait')],{signal:controller.signal});
  controller.abort(); await assert.rejects(job,{code:'JEV_ABORTED'});
  await assert.rejects(p.decide([item()]),{code:'JEV_BUSY'});
  const end = Date.now()+3000;
  for (;;) {
    await delay(20);
    try { assert.equal((await p.decide([item()])).calls,3); break; }
    catch (e) { if (e.code !== 'JEV_BUSY' || Date.now() >= end) throw e; }
  }
});

test('invalid/oversized reply and deadline close the lane with no implicit respawn', offline, async () => {
  for (const [id,timeoutMs,code] of [['malformed',5000,'JEV_PROTOCOL_ERROR'],['excess',5000,'JEV_PROTOCOL_ERROR'],['wait',15,'JEV_TIMEOUT']]) {
    const p = createModalJevProvider({python, timeoutMs},standin);
    try {
      await assert.rejects(p.decide([item(id)]),{code});
      await assert.rejects(p.decide([item()]),{code:'JEV_CLOSED'});
    } finally { p.close(); }
  }
});
