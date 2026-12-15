import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createSession } from '../../application/createSession.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';

function arena() {
  const env = createBlankWorld();
  env.floor.scale.set(4,1,4);
  env.colliders[0].halfExtents = [48,.12,48];
  env.layout.bounds = { min: [-47,-47], max: [47,47] };
  return env;
}

for (const count of [256,512,1000]) {
  const { world, scene } = createSession(null, {
    environmentFactory: arena, partition: { maxAgents: count, radius: 18, focusId: 'npc_0' },
  });
  const ids = Array.from({ length: count }, (_, i) => 'npc_' + i);
  try {
    await world.init();
    await world.sceneGraph.batch(async () => {
      for (const [i,id] of ids.entries()) {
        const position = [(i%32 - 16)*2, 0, (Math.floor(i/32)-16)*2];
        // First pair of each row shares a lane with a slow leader.
        if (i%32 === 1) position[0] = -31.1;
        await world.spawn('agent', { id, position });
      }
    });
    await assert.rejects(world.spawn('agent'), { code: 'AGENT_LIMIT_REACHED' });
    for (const [i,id] of ids.entries()) world.npcs.command({ operation:'set', actorId:id,
      config:{ goal:{kind:'watch', targetId:ids[i ^ 1]} } });
    assert.equal(world.npcs.configured.size, count);
    assert.ok((await world.navigation.ensureBuilt()).success);
    const start = performance.now();
    const requests = ids.map((id,i) => {
      const lane = i%32 < 2;
      const target = lane ? [-28,0,world.physics.getPosition(id)[2]] : world.physics.getPosition(ids[i ^ 1]);
      return world.locomotion.navigate(id, target, { speed: i%32 === 1 ? .1 : 2.2 });
    });
    await setImmediate();
    const pathMs = performance.now()-start;
    assert.equal(world.locomotion.tasks.size, count);
    const samples = [];
    let neighbors = 0, queued = 0, candidates = 0;
    for (let frame = 0; frame < 30; frame++) {
      const t = performance.now();
      scene.step();
      samples.push(performance.now()-t);
      const stats = world.locomotion.crowdStats;
      candidates += stats.candidates;
      queued += stats.queued;
      for (const task of world.locomotion.tasks.values()) neighbors += task.avoidanceCount;
    }
    assert.ok(neighbors > 0);
    assert.ok(queued > 0);
    assert.ok(candidates < count*count*30);
    assert.ok(ids.every(id => world.physics.getPosition(id).every(Number.isFinite)));
    samples.sort((a,b) => a-b);
    console.log({count, pathMs, medianMs:samples[14], p95Ms:samples[28], candidates, neighbors, queued});
    world.locomotion.cancelAll();
    await Promise.all(requests);
    // Separate completion check. Move the entire crowd down parallel lanes
    // from the positions reached during the confrontation above.
    const exits = ids.map(id => {
      const [x,y,z] = world.physics.getPosition(id);
      return world.locomotion.navigate(id, [x,y,z+1]);
    });
    await setImmediate();
    for (let step = 0; step < 120 && world.locomotion.tasks.size; step++) scene.step();
    world.locomotion.cancelAll();
    const results = await Promise.all(exits);
    const arrived = results.filter(result => result.status === 'arrived').length;
    console.log({ count, arrived });
    assert.equal(arrived, count);
  } finally { scene.close(); world.dispose(); }
}
