import { expect, it, vi } from 'vitest';
import * as sdk from '../../sdk/runtime/src/index.js';

async function usingWorld(run) {
  const world = sdk.createHeadlessWorld();
  try { await world.init(); await run(world); } finally { world.dispose(); }
}

it('rejects queued reads on disposal without waiting for a blocked writer',()=>usingWorld(async world=>{
  const lane=sdk.getWorldScheduler(world),gate=Promise.withResolvers(),entered=Promise.withResolvers();
  const write=lane.mutate('blocked',async()=>{entered.resolve();await gate.promise;},{expectedRevision:0}).catch(e=>e);
  await entered.promise;
  const queued=lane.observe().catch(e=>e.code);
  world.dispose();
  try {
    expect(await Promise.race([queued,new Promise(resolve=>setImmediate(()=>resolve('pending')))])).toBe('WORLD_RUNTIME_DISPOSED');
    await expect(lane.step()).rejects.toMatchObject({code:'WORLD_RUNTIME_DISPOSED'});
  } finally { gate.resolve();await write; }
}));

it('documents why a direct read and clock step are not a committed view', () => usingWorld(async world => {
  const gate = Promise.withResolvers(), entered = Promise.withResolvers();
  const write = world.mutate('temporary cup', async () => {
    await world.commands.spawn('cup', { id:'temporary' });
    entered.resolve();
    await gate.promise;
    return { committed:false };
  });
  await entered.promise;
  expect(world.snapshot().objects.map(x => x.id)).toContain('temporary');
  expect(world.simulation.step().tick).toBe(1);
  gate.resolve();
  await write;
  expect(world.snapshot().objects).toHaveLength(0);
  expect(world.simulation.tick).toBe(1);
}));

it('does not expose a failed edit or step its clock while an owner write is pending', () => usingWorld(async world => {
  const lane = sdk.getWorldScheduler(world);
  const gate = Promise.withResolvers(), entered = Promise.withResolvers();
  const write = lane.mutate('temporary cup', async () => {
    await world.commands.spawn('cup', {id:'temporary'});
    entered.resolve(); await gate.promise;
    throw new Error('discard');
  }, {expectedRevision:0});
  const failure = expect(write).rejects.toThrow('discard');
  await entered.promise;
  const observe = lane.observe(), step = lane.step(), after = lane.observe();
  await Promise.resolve();
  expect(world.simulation.tick).toBe(0);
  gate.resolve();
  await failure;
  expect(await observe).toMatchObject({revision:0,tick:0,snapshot:{objects:[]}});
  expect(await step).toMatchObject({tick:1});
  expect(await after).toMatchObject({revision:0,tick:1,snapshot:{objects:[]}});
}));

it('shares an owner lane and checks revision at execution, not at submission', () => usingWorld(async world => {
  const a=sdk.getWorldScheduler(world), b=sdk.getWorldScheduler(world);
  expect(a).toBe(b);
  const rev=(await a.observe()).revision, stale=vi.fn();
  const first=a.mutate('place cup',()=>world.commands.spawn('cup',{id:'c'}),{expectedRevision:rev});
  const second=b.mutate('stale',stale,{expectedRevision:rev});
  await expect(first).resolves.toBe('c');
  await expect(second).rejects.toMatchObject({code:'REVISION_CONFLICT'});
  await expect(a.mutate('missing',stale,{})).rejects.toMatchObject({code:'REVISION_REQUIRED'});
  expect(stale).not.toHaveBeenCalled();
  expect(await a.observe()).toMatchObject({revision:1,tick:0,snapshot:{objects:[{id:'c'}]}});
}));

it('cancels queued work immediately and does not release an active edit before rollback', () => usingWorld(async world => {
  const lane=sdk.getWorldScheduler(world), pending=new AbortController(), active=new AbortController();
  const gate=Promise.withResolvers(), entered=Promise.withResolvers();
  const edit=lane.mutate('cancelled',async()=>{
    await world.commands.spawn('cup',{id:'c'});
    entered.resolve(); await gate.promise;
  },{expectedRevision:0,signal:active.signal});
  const editFailure=expect(edit).rejects.toMatchObject({name:'AbortError'});
  await entered.promise;
  const cancelled=lane.step({signal:pending.signal});
  pending.abort();
  await expect(cancelled).rejects.toMatchObject({name:'AbortError'});
  active.abort();
  const later=lane.observe();
  expect(world.simulation.tick).toBe(0);
  gate.resolve(); await editFailure;
  expect(await later).toMatchObject({revision:0,tick:0,snapshot:{objects:[]}});
}));

it('rejects a conflicting out-of-lane writer and a disposed world instead of showing partial state', () => usingWorld(async world => {
  const lane=sdk.getWorldScheduler(world), gate=Promise.withResolvers(), entered=Promise.withResolvers();
  const raw=world.mutate('out-of-lane',async()=>{entered.resolve(); await gate.promise;});
  await entered.promise;
  await expect(lane.observe()).rejects.toMatchObject({code:'WORLD_MUTATION_BUSY'});
  await expect(lane.step()).rejects.toMatchObject({code:'WORLD_MUTATION_BUSY'});
  gate.resolve(); await raw;
  world.dispose();
  await expect(lane.observe()).rejects.toMatchObject({code:'WORLD_RUNTIME_DISPOSED'});
}));

it('isolates worlds and refuses observations of an uninitialized or quarantined runtime', async () => {
  const fresh=sdk.createHeadlessWorld(), lane=sdk.getWorldScheduler(fresh);
  try {
    await expect(lane.observe()).rejects.toMatchObject({code:'WORLD_RUNTIME_NOT_READY'});
    await fresh.init();
    const waiting=Promise.withResolvers(), entered=Promise.withResolvers();
    const first=lane.mutate('wait',async()=>{entered.resolve();await waiting.promise;},{expectedRevision:0});
    await entered.promise;
    try { await usingWorld(async other=>{
      expect(sdk.getWorldScheduler(other)).not.toBe(lane);
      expect((await sdk.getWorldScheduler(other).step()).tick).toBe(1);
    }); } finally { waiting.resolve(); await first; }
    fresh.quarantine('TEST_FAULT');
    await expect(lane.observe()).rejects.toMatchObject({code:'PROJECT_RUNTIME_QUARANTINED',cause:'TEST_FAULT'});
  } finally {fresh.dispose();}
});
