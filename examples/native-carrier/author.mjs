import assert from 'node:assert/strict';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {AgentScape,mountNativeCarrier,nativeCarrierStateCodec,WorldStorage,MemoryWorldBlocks} from 'agentscape3d-engine';
import {layouts,createCarrierWorld,registerRide} from './worlds.mjs';

const installed=(await realpath(fileURLToPath(import.meta.resolve('agentscape3d-engine')))).replaceAll('\\','/');
assert.ok(installed.endsWith('/node_modules/agentscape3d-engine/dist/node.js'),'Use installed public Engine package');
const api={attach:AgentScape.attach,mount:mountNativeCarrier,codec:nativeCarrierStateCodec};
async function job(world,layout){
  const action=world.host.scene.interact({action:'invoke',actor:layout.actorId,target:layout.platformId,name:'ride'});
  for(let i=0;i<1800&&world.host.scene.getJob(action.id).status==='running';i++){
    world.step();if(i%12===0)await yieldTurn();else await Promise.resolve();
  }
  assert.notEqual(world.host.scene.getJob(action.id).status,'running','Carrier job exceeded the acceptance bound');
  const result=await world.host.scene.waitJob(action.id);
  assert.equal(result.status,'succeeded',JSON.stringify(world.carrier.read()));
  assert.equal(result.result.verification.status,'verified');
  const actual=world.carrier.verifyArrival('to');assert.equal(actual.verified,true);assert.equal(actual.cargoPhysicsVerified,true);
  return world.carrier.read().last;
}
for(const [name,layout] of Object.entries(layouts)){
  let world,restored,unregister;
  try{
    world=await createCarrierWorld(api,layout);world.step(60);unregister=registerRide(world,layout);
    const proof=await job(world,layout);
    assert.equal(proof.contactTicks,360);assert.ok(proof.maxDriftM<.12);
    const snapshot=world.carrier.snapshot();assert.equal(snapshot.dock,'to');
    await world.host.scene.extensionState.set(nativeCarrierStateCodec.id,snapshot,{required:true});
    const storage=new WorldStorage(new MemoryWorldBlocks()),overlay=await world.host.scene.saveOverlay(storage);
    unregister();unregister=null;world.close();world=null;
    // Native kinematic pose belongs to the trusted host: recreate at the declared
    // dock before restoring native dynamics and managed actor state.
    restored=await createCarrierWorld(api,layout,{dock:snapshot.dock,spawnActor:false,install:false});
    await restored.host.scene.restoreOverlay(storage,overlay);
    const preference=restored.host.scene.extensionState.get(nativeCarrierStateCodec.id);assert.deepEqual(preference,snapshot);
    restored.mount(preference);const p=restored.read().deck;restored.step(20);
    assert.deepEqual(restored.read().deck,p);assert.equal(restored.carrier.read().owner,null);
    assert.equal(restored.carrier.verifyArrival('to').verified,false);
    console.log(JSON.stringify({author:name,proof,restoredDock:restored.carrier.read().state,oldAuthority:false}));
  }finally{unregister?.();restored?.close();world?.close();}
}
