import { createHeadlessWorld, type HeadlessWorld, type WorldSnapshot, type SceneExtensionCodec } from 'agentscape3d-runtime';
import { createRapierPhysics } from 'agentscape3d-runtime/rapier';
import { createJoltPhysics } from 'agentscape3d-runtime/jolt';
import { createRecastNavigation } from 'agentscape3d-runtime/recast';

for (const physicsFactory of [undefined,createRapierPhysics,createJoltPhysics]) {
  const world:HeadlessWorld = createHeadlessWorld({physicsFactory,navigationBackendFactory:createRecastNavigation});
  await world.init();
  const state:WorldSnapshot = world.snapshot();
  await world.restore(state);
  const spawned = await world.mutate('cup',()=>world.commands.spawn('cup',{position:[0,2,0]}));
  if (typeof spawned === 'string') world.commands.transform(spawned,{position:[0,1,0]});
  world.dispose();
}

// A diagnostic view cannot be installed as a world-owned provider.
declare const observations:Pick<HeadlessWorld,'physics'|'navigation'>;
// @ts-expect-error A profile-only object cannot run a simulation.
createHeadlessWorld({physicsFactory:() => ({profile:() => observations.physics.profile()})});
// @ts-expect-error A profile-only object cannot build or query routes.
createHeadlessWorld({navigationBackendFactory:() => ({profile:() => observations.navigation!.profile()})});

const captionCodec:SceneExtensionCodec={id:'example.caption',version:1,parse(value){return value;}};
const preview=createHeadlessWorld({extensionCodecs:[captionCodec],
  centerIndexFactory:centers=>(origin,radius)=>centers.flatMap(([x],i)=>Math.abs(x-origin[0])<=radius?[i]:[])
});
await preview.init();
const capture=preview.spatial?.captureCenterQuery();
const capturedBounds=capture?.getBounds('cup');
if(capturedBounds) {
  capture?.within(capturedBounds.center,1);
  // @ts-expect-error Captured bounds are a read-only value contract.
  capturedBounds.center[0]=42;
}

const snapshot=preview.snapshot();
snapshot.extensions={'example.caption':{version:1,required:false,state:{text:'North'}}};
await preview.restore(snapshot);
preview.dispose();
import { WorldStorage, MemoryWorldBlocks, createWorldLock, importWorld } from 'agentscape3d-runtime/storage';
const injectedStorage = new WorldStorage(new MemoryWorldBlocks({maxBytes:4096}));
declare const worldRoot: {hash:string;bytes:number;kind:'world'};
declare const packageLock: Uint8Array;
const delivery = { lock:createWorldLock(worldRoot,packageLock),packageLock };
declare const stream:AsyncIterable<Uint8Array>;
void importWorld(createHeadlessWorld(),injectedStorage,stream,{delivery});

import {getWorldScheduler} from 'agentscape3d-runtime';
const lane = getWorldScheduler(preview);
const current = await lane.observe();
const scheduledValue:string = await lane.mutate('edit',()=>'value',{expectedRevision:current.revision});
const tick:number = (await lane.step({signal:new AbortController().signal})).tick;
// @ts-expect-error Multi-agent edits require an explicitly observed revision.
void lane.mutate('unguarded',()=>{});
