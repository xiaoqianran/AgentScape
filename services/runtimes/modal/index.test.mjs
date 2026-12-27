import test from 'node:test';
import assert from 'node:assert/strict';
import {Writable} from 'node:stream';
import {modalComputerProvider} from './index.mjs';

const alice = {world:'house', actor:'alice', session:'s1'};
const request = {project:{version:1,files:{'main.mjs':'// fixture'}}, run:['main.mjs'], export:['answer.txt']};

test('host transport binds identity separately, never executes a project on the host', async () => {
  let callCount = 0;
  const launch = (binary, args, opts, done) => {
    ++callCount;
    assert.equal(binary, process.execPath);
    assert.ok(args.includes('-E') && args.includes('-s'));
    assert.match(args.at(-2), /bridge\.py$/);
    assert.equal(args.at(-1), 'host-app');
    assert.equal(opts.timeout, 150000);
    return {stdin: new Writable({write(chunk, enc, next){
      assert.deepEqual(JSON.parse(chunk.toString()), {...request,owner:alice});
      next();
      setImmediate(()=>done(null, '{"exitCodes":[0],"project":{"version":1,"files":{"answer.txt":"hello"}}}'));
    }})};
  };
  const provider = modalComputerProvider({python:process.execPath,app:'host-app'},launch);
  const first = provider.runProject(alice, {...request,owner:'user supplied and ignored'});
  await assert.rejects(provider.runProject(alice,request), /capacity/);
  assert.equal((await first).project.files['answer.txt'], 'hello');
  await provider.runProject(alice, request);
  assert.equal(callCount,2);
});

test('bad identity and uncertain termination fail closed', async () => {
  const launch = (binary,args,opts,done) => ({stdin:new Writable({write(c,e,next){
    next(); setImmediate(()=>done({code:1}, 'private traceback'));
  }})});
  const provider = modalComputerProvider({python:process.execPath,app:'host-app'},launch);
  await assert.rejects(provider.runProject({},request), /principal/);
  await assert.rejects(provider.runProject(alice,request), /^Error: Computer completion not confirmed$/);
  await assert.rejects(provider.runProject(alice,request), /capacity/);
});

test('real Python pipe rejects input before importing Modal or allocating', {skip: !process.env.TEST_PYTHON}, async () => {
  const provider = modalComputerProvider({python:process.env.TEST_PYTHON, app:'offline-test'});
  for(let i=0;i<2;i++)
    await assert.rejects(provider.runProject(alice,{...request,run:['invalid']}), /Invalid computer request/);
});

import {createModalRuntime} from './index.mjs';
const targets={sum:{mode:'function',app:'sample',fn:'sum'},ping:{mode:'app',url:'https://sample.modal.run'}};
test('auto and explicit routing never infer deployments from user data',async()=>{
  const calls=[];
  const sandbox={runProject:(o,v)=>[o,v],desktop:(o,p,v)=>[o,p,v],inspect:()=>null};
  const r=createModalRuntime({targets},{sandbox,call:async(_,route,input)=>{calls.push(route.mode);return input;}});
  for(const target of ['sum','ping']){
    assert.equal(await r.execute(alice,{target,input:12}),12);
    await r.execute(alice,{target,mode:targets[target].mode,input:{}});
  }
  assert.deepEqual(calls,['function','function','app','app']);
  assert.deepEqual(await r.execute(alice,{mode:'sandbox',target:'project',input:request}),[alice,request]);
  for(const profile of ['linux-desktop','windows-desktop'])
    assert.deepEqual(await r.desktop(alice,profile,{action:'frame'}),[alice,profile,{action:'frame'}]);
  assert.equal(r.inspect(alice).session,null);
  for(const target of ['constructor','missing','sum','project'])
    await assert.rejects(r.execute(alice,{mode:'app',target}));
  for(const url of ['https://localhost','https://x.modal.run.evil','http://x.modal.run'])
    assert.throws(()=>createModalRuntime({targets:{bad:{mode:'app',url}}},{sandbox}));
});
test('one in-flight call per target, no automatic replay after failure',async()=>{
  let fail;
  const r=createModalRuntime({targets},{sandbox:{},call:()=>new Promise((_,reject)=>{fail=reject;})});
  const pending=r.execute(alice,{target:'sum'});
  await assert.rejects(r.execute(alice,{target:'sum'}),/Unavailable/);
  fail(Error('offline'));await assert.rejects(pending,/offline/);
  const again=r.execute(alice,{target:'sum'});fail(Error('later'));await assert.rejects(again,/later/);
});
