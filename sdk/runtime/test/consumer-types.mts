import { createHeadlessWorld, type HeadlessWorld, type WorldSnapshot } from 'agentscape3d-runtime';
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
