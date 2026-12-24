// From a checkout: build sdk/engine, then node examples/extension-state/reopen.mjs.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AgentScape} from '../../sdk/engine/dist/node.js';

const id='example.room-label';
const codec={id,version:1,parse(state){
  if(typeof state?.label!=='string')throw new Error('label must be a string');
  return {label:state.label}; // Only public, durable fields. Not the host session.
}};
const dir=await mkdtemp(join(tmpdir(),'agentscape-ext-')),file=join(dir,'room.json');
const open=(options={})=>AgentScape.open({environment:'monument-hall',autoStart:false,...options});
let scene;
try {
  scene=await open({extensionCodecs:[codec]});
  await scene.extensionState.set(id,{label:'Reading room'});
  await writeFile(file,JSON.stringify((await scene.save()).value));scene.close();
  scene=await open({bundle:await readFile(file,'utf8')});
  assert.equal(scene.extensionState.get(id),undefined);
  const resaved=(await scene.save()).value;
  await writeFile(file,JSON.stringify(resaved));scene.close();
  scene=await open({bundle:await readFile(file,'utf8'),extensionCodecs:[codec]});
  assert.deepEqual(scene.extensionState.get(id),{label:'Reading room'});
  console.log(JSON.stringify({state:scene.extensionState.get(id),dataVersion:resaved.snapshot.extensions[id].version,engine:resaved.lock.engine,content:resaved.lock.content},null,2));
} finally {scene?.close();await rm(dir,{recursive:true,force:true});}
