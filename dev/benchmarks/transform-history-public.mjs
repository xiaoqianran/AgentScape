// Sequential fresh processes only. No renderer, network, accelerated GPU, or raised quotas.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {cpus} from 'node:os';
import * as THREE from 'three';
import {createParallelDepot,A} from '../../examples/parallel-depot/world.js';

const indexed=Number(process.env.INDEXED||1000), native=Number(process.env.NATIVE||128);
const rounds=Number(process.env.ROUNDS||9),warmups=2,profile=process.env.PROFILE==='1';
assert.ok(Number.isSafeInteger(rounds) && rounds>=1 && rounds<=100);
assert.ok(Number.isInteger(indexed) && indexed>=native+2 && indexed<=10000);
assert.ok(native>=8 && native<=1024 && Number.isInteger(native));
const {host,close}=await createParallelDepot(),{world,scene}=host;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
try {
  const geometry=new THREE.BoxGeometry(.25,.5,.25), material=new THREE.MeshBasicMaterial();
  for(let i=8;i<native;i++){
    const object=new THREE.Mesh(geometry,material);
    object.position.set(16+i%48, .25, -16+Math.floor(i/48));
    scene.native.scene.add(object);
    scene.native.bindComponent({id:'shelf-'+i,object,physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.125,.25,.125]}]}});
  }
  const managed=world.store.size, semantic=indexed-managed-native;
  const inventory={schemaVersion:2,categories:['shelf'],provenance:{source:'synthetic-transform-history-inventory'},instances:Array.from({length:semantic},(_,i)=>({
    id:'tag-'+i,label:'shelf',center:[i,1,0],bbox:{min:[i-.2,0,-.25],max:[i+.2,2,.25]}
  }))};
  world.sceneGraph.setEnvironmentSemantics('bench',inventory);
  const relations=()=>{world.sceneGraph.update();return world.sceneGraph.list();};
  const pos=()=>world.store.get(A).object.position.toArray(), solver=()=>world.physics.getPosition(A);
  const nativeState=()=>world.snapshot().nativePhysics.bodies.map(({bindingId,...body})=>body);
  assert.equal(nativeState().length,native);
  const graph=()=>digest(relations()), read=()=>world.observation.relations([A],{limit:8});
  const edit=p=>scene.apply({operations:[{type:'setTransform',id:A,transform:{position:p}}]});
  assert.equal(relations().filter(edge=>edge.predicate==='HAS_INSTANCE').length,semantic);
  scene.step(); world.history.clear();
  const beforeNative=digest(nativeState());
  const sample={edit:[],undo:[],redo:[],rollback:[],noop:[]},proof=[],profileCommitMs=[];
  // Separate baseline-only diagnostic run, never combine its samples with A/B.
  let phase='idle';
  if(profile){
    const commit=world.history.commit;
    world.history.commit=function(...args){
      if(phase!=='edit')return commit.apply(this,args);
      const start=performance.now();try{return commit.apply(this,args);}finally{profileCommitMs.push(performance.now()-start);}
    };
  }
  const timed=async(name,fn,record)=>{const start=performance.now(),value=await fn();if(record)sample[name].push(performance.now()-start);return value;};
  for(let i=0;i<warmups+rounds;i++){
    const record=i>=warmups, before=pos(), beforeSolver=solver(), beforeGraph=graph(),depth=world.history.status().undo;
    const next=[i%2?-3.8:-4.2,before[1],before[2]];
    phase=record?'edit':'warmup';
    const applied=await timed('edit',async()=>{const r=await edit(next);read();return r;},record);
    phase='idle';
    assert.equal(applied.status,'succeeded');assert.equal(world.history.status().undo,depth+1);assert.deepEqual(pos(),next);
    const afterGraph=graph(),afterSolver=solver();
    await timed('undo',()=>scene.history({operation:'undo'}),record);
    assert.deepEqual(pos(),before);assert.deepEqual(solver(),beforeSolver);assert.equal(graph(),beforeGraph);
    await timed('redo',()=>scene.history({operation:'redo'}),record);
    assert.deepEqual(pos(),next);assert.deepEqual(solver(),afterSolver);assert.equal(graph(),afterGraph);
    const unchanged=await timed('noop',()=>edit(next),record);
    assert.equal(unchanged.status,'succeeded');assert.equal(world.history.status().undo,depth+1);
    const transform=world.commands.transform;
    world.commands.transform=function(...args){transform.apply(this,args);throw Error('test-after-write');};
    let failed;try{failed=await timed('rollback',()=>edit([next[0]+.3,next[1],next[2]]),record);}
    finally{world.commands.transform=transform;}
    assert.equal(failed.status,'failed');assert.deepEqual(pos(),next);assert.deepEqual(solver(),afterSolver);
    assert.equal(graph(),afterGraph);assert.equal(world.history.status().undo,depth+1);
    proof.push([before,afterSolver,beforeGraph,afterGraph,failed.value.failed.index,digest(read())]);
  }
  assert.equal(digest(nativeState()),beforeNative,'unrelated native bodies must survive history operations');
  proof.push(beforeNative);
  console.log('MEASURE '+JSON.stringify({indexed,managed,native,semantic,nativeCap:1024,rounds,warmups,
    node:process.version,cpu:cpus()[0].model,sample,...(profile?{profileCommitMs}:{}),proof:digest(proof)}));
} finally {close();}
