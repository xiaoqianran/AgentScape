import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {cpus,freemem} from 'node:os';
import {createSession} from '../../application/createSession.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';

const count=Number(process.argv[2]||100), edits=Number(process.argv[3]||30);
assert(Number.isInteger(count)&&count>=20&&count<=300);
assert(Number.isInteger(edits)&&edits>=6&&edits<=110);
assert(global.gc,'Run with --expose-gc');
const start=performance.now(), mib=2**20, memory=()=>process.memoryUsage();
function guard(){if(memory().rss>1024*mib||freemem()<2048*mib||performance.now()-start>150000)throw Error('BENCH_BUDGET_EXCEEDED');}
function heap(){global.gc();global.gc();return memory().heapUsed/mib;}
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sample={edit:[],undo:[],redo:[]};
const timed=async(name,operation)=>{const t=performance.now(),result=await operation();sample[name].push(performance.now()-t);return result;};
const {world,scene}=createSession(null,{environmentFactory:()=>createBlankWorld({id:'history-scale'})});
await world.init();
try {
  // Real managed physical assets, not synthetic semantic inventory.
  for(let i=0;i<count;i+=32){
    const operations=Array.from({length:Math.min(32,count-i)},(_,j)=>{
      const n=i+j;return {type:'add',model:{id:'body-'+n,asset:'builtin://cup',level:'physical',position:[(n%30)*2,.5,Math.floor(n/30)*2]}};
    });
    const r=await scene.apply({operations});assert.equal(r.status,'succeeded');guard();
  }
  assert.equal(world.store.size,count);assert.equal(world.physics.entries.size,count);
  world.history.clear();
  const states=[hash([world.snapshot(),world.physics.captureState()])];
  const baselineHeap=heap(),samples=[];
  const id='body-0',edit=x=>scene.apply({operations:[{type:'setTransform',id,transform:{position:[x,.5,0]}}]});
  const snapshot=()=>hash([world.snapshot(),world.physics.captureState()]);
  for(let i=0;i<edits;i++){
    const result=await timed('edit',()=>edit(i%2?.2:.3));
    assert.equal(result.status,'succeeded');states.push(snapshot());guard();
    if((i+1)%10===0)samples.push({edits:i+1,heapMiB:heap(),rssMiB:memory().rss/mib});
  }
  const retainedHeap=heap(),depth=world.history.status().undo;
  assert.equal(depth,Math.min(edits,100));
  const unrelated=world.store.get('body-1').object;
  const transform=world.commands.transform;
  world.commands.transform=function(...args){transform.apply(this,args);throw Error('bench-after-write');};
  let result;try{result=await edit(.8);}finally{world.commands.transform=transform;}
  assert.equal(result.status,'failed');assert.equal(snapshot(),states.at(-1));
  assert.equal(world.history.status().undo,depth);
  // Public undo/redo, verify exact logical + physics snapshots, not just receipt.
  const proof=[];
  for(let i=0;i<6;i++){
    const r=await timed('undo',()=>scene.history({operation:'undo'}));
    assert.equal(r.value.applied,true);assert.equal(snapshot(),states[edits-i-1]);proof.push(snapshot());guard();
  }
  for(let i=0;i<6;i++){
    const r=await timed('redo',()=>scene.history({operation:'redo'}));
    assert.equal(r.value.applied,true);assert.equal(snapshot(),states[edits-5+i]);proof.push(snapshot());guard();
  }
  // Object3D identity across full restoration is not contractual; record, don't assert.
  const preservedUnrelated=world.store.get('body-1').object===unrelated;
  const retainedJsonBytes=Buffer.byteLength(JSON.stringify(world.history.undoStack));
  world.history.clear();
  const clearedHeap=heap();
  console.log('ROW '+JSON.stringify({count,edits,depth,node:process.version,cpu:cpus()[0].model,baselineHeap,retainedHeap,clearedHeap,retainedJsonBytes,samples,sample,proof:hash(proof),preservedUnrelated,totalMs:performance.now()-start}));
}finally{scene.close();world.dispose();}
