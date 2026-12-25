import assert from 'node:assert/strict';
import { createHeadlessWorld, getWorldScheduler } from 'agentscape3d-runtime';

const world = createHeadlessWorld();
try {
  await world.init();
  const {observe, mutate, step} = getWorldScheduler(world);
  const {revision} = await observe();
  const results = await Promise.allSettled(['a', 'b'].map(id =>
    mutate('spawn', () => world.commands.spawn('cup', {id}), {expectedRevision:revision})));
  assert.equal(results[0].value, 'a');
  assert.equal(results[1].reason.code, 'REVISION_CONFLICT');
  const [frame, state] = await Promise.all([step(), observe()]);
  assert.equal(frame.tick, 1);
  assert.equal(state.revision, 1);
  assert.equal(state.tick, frame.tick);
  assert.deepEqual(state.snapshot.objects.map(object => object.id), ['a']);
  console.log('owner scheduler: one competing write committed, one rejected; revision 1 / tick 1');
} finally { world.dispose(); }
