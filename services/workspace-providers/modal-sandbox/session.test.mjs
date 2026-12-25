import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Writable,PassThrough} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {modalSessionProvider} from './index.mjs';
const alice={world:'house',actor:'alice',session:'s1'};
const req={project:{version:1,files:{'main.mjs':'// test'}},run:['main.mjs'],export:[]};
function mock({code=0,replyDelay=0}={}){
  const children=[];
  function launch(){
    const child=new EventEmitter();child.stdout=new PassThrough();child.requests=[];
    child.stdin=new Writable({write(chunk,encoding,done){
      child.requests.push(JSON.parse(chunk.toString()));done();
      setTimeout(()=>child.stdout.write(JSON.stringify({exitCodes:[0],project:{version:1,files:{}}})+'\n'),replyDelay);
    },final(done){done();setImmediate(()=>child.emit('close',code));}});
    children.push(child);return child;
  }
  return {children,launch};
}
test('lazy reuse, no cross-session writer, explicit close then reopen',async()=>{
  const {children,launch}=mock(),p=modalSessionProvider({python:process.execPath,app:'test'},launch);
  assert.equal(children.length,0);
  const first=p.runProject(alice,req);
  await assert.rejects(p.runProject(alice,req),/capacity/);
  await first;
  await p.runProject(alice,req);
  assert.equal(children.length,1);assert.equal(children[0].requests.length,2);
  await assert.rejects(p.runProject({...alice,session:'s2'},req),/session/);
  await p.close(alice);await p.runProject({...alice,session:'s2'},req);
  assert.equal(children.length,2);await p.close({...alice,session:'s2'});
});
test('idle release with two concurrent residents, no third allocation',async()=>{
  const {children,launch}=mock(),p=modalSessionProvider({python:process.execPath,app:'test',idleMs:35},launch);
  const bob={...alice,actor:'bob'},cat={...alice,actor:'cat'};
  await Promise.all([p.runProject(alice,req),p.runProject(bob,req)]);
  await assert.rejects(p.runProject(cat,req),/capacity/);
  await delay(100);
  assert.ok(children.every(c=>c.stdin.writableEnded));
  await p.runProject(cat,req);assert.equal(children.length,3);await p.close(cat);
});
test('pending work is not reaped by the idle timer',async()=>{
  const {children,launch}=mock({replyDelay:75}),p=modalSessionProvider({python:process.execPath,app:'test',idleMs:20},launch);
  const request=p.runProject(alice,req);
  await delay(40);assert.equal(children[0].stdin.writableEnded,false);
  await assert.rejects(p.close(alice),/busy/);
  await request;await delay(75);
  assert.equal(children[0].stdin.writableEnded,true);
});
test('uncertain termination keeps actor slot blocked',async()=>{
  const {launch}=mock({code:1}),p=modalSessionProvider({python:process.execPath,app:'test'},launch);
  await p.runProject(alice,req);await assert.rejects(p.close(alice),/termination/);
  await assert.rejects(p.runProject(alice,req),/capacity/);
});
test('real Python pipe rejects invalid input before Modal allocation',{skip:!process.env.TEST_PYTHON},async()=>{
  const p=modalSessionProvider({python:process.env.TEST_PYTHON,app:'offline-test'});
  await assert.rejects(p.runProject(alice,{...req,run:['missing.py']}),/Invalid computer request/);
  await assert.rejects(p.runProject(alice,{...req,run:['missing.py']}),/Invalid computer request/);
});
