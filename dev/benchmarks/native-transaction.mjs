// Run one process per trial. BENCH_ROOT selects the production checkout under test.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {setImmediate} from 'node:timers/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from 'three';

const root=resolve(process.env.BENCH_ROOT||'.'),load=p=>import(pathToFileURL(resolve(root,p)).href);
const {createParallelDepot,A}=await load('examples/parallel-depot/world.js');
const {StudioLiveBridgeClient}=await load('apps/studio/bridge/StudioLiveBridgeClient.js');
const sizes=(process.env.BENCH_COUNTS||'16,64,256,1024').split(',').map(Number);
assert.ok(sizes.every(n=>Number.isInteger(n)&&n>=8&&n<=1024));

for(const size of sizes){
  const f=await createParallelDepot(),{world,scene}=f.host,bridge=new StudioLiveBridgeClient({world,scene});
  try{
    const geometry=new THREE.BoxGeometry(.25,.5,.25),material=new THREE.MeshBasicMaterial();
    for(let i=8;i<size;i++){
      const object=new THREE.Mesh(geometry,material);
      object.position.set(17+i%48*1.2,.25,-15+Math.floor(i/48)*1.2);
      scene.native.scene.add(object);
      scene.native.bindComponent({id:'shelf-'+i,object,physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.125,.25,.125]}]}});
    }
    scene.step();world.history.clear();
    let start=performance.now();
    const started=await bridge.execute({method:'actorRoleInteract',args:{interaction:{
      actor:A,target:'west-parcel',action:'invoke',name:'pickup',source:'native-physics',args:{}
    }}});
    let steps=0;
    for(;steps<1800&&scene.getJob(started.id).status==='running';steps++){
      scene.step();if(steps%12===0)await setImmediate();else await Promise.resolve();
    }
    const full=performance.now()-start;
    assert.equal(scene.getJob(started.id).result.verification.status,'verified');
    assert.equal(world.interactions.heldByAgent(A),'west-parcel');assert.equal(world.history.status().undo,1);
    start=performance.now();await world.history.undo();const undo=performance.now()-start;
    assert.equal(Boolean(world.interactions.heldByAgent(A)),false);
    start=performance.now();await world.history.redo();const redo=performance.now()-start;
    assert.equal(world.interactions.heldByAgent(A),'west-parcel');

    start=performance.now();const before=world.physics.getPosition('east-parcel');
    await assert.rejects(world.mutate('injected-after-native-write',()=>{
      world.physics.setPosition('east-parcel',[4,2,-3.1]);throw new Error('injected');
    }),/injected/);
    const rollback=performance.now()-start;
    assert.deepEqual(world.physics.getPosition('east-parcel'),before);
    assert.equal(world.interactions.heldByAgent(A),'west-parcel');assert.equal(world.history.status().undo,1);
    console.log('MEASURE '+JSON.stringify({size,steps,full,undo,redo,rollback}));
  }finally{bridge.dispose();f.close();}
}
