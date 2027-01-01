import { setImmediate } from 'node:timers/promises';
import { expect, test, vi } from 'vitest';
import { createParallelDepot, A, B } from '../../examples/parallel-depot/world.js';

const west = z => [-4, 0, z];
const east = z => [4, 0, z];
const walk = (scene, z = -1.6) => scene.startActorMovement({actor:A, position:west(z)});
const peer = (scene, z = -1.6) => scene.interactActor({action:'navigate', actor:B, position:east(z)});
const gap = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
async function step(scene, count = 1) {
  for (let i = 0; i < count; i++) {
    scene.step();
    await setImmediate();
  }
}
async function finish(scene, ...jobs) {
  for (let i = 0; i < 400 && jobs.some(job => scene.getJob(job.id).status === 'running'); i++) await step(scene);
  const results = jobs.map(job => scene.getJob(job.id));
  expect(results.every(job => job.status !== 'running')).toBe(true);
  return results;
}

test('small 60 Hz corrections retain the original path but verify the latest coordinate', async () => {
  const f = await createParallelDepot();
  const {scene, world} = f.host;
  try {
    await world.navigation.ensureCurrent();
    const find = vi.spyOn(world.navigation, 'findPath');
    const control = walk(scene);
    let revision = 0, target;
    await step(scene);
    for (let i = 1; i <= 160 && scene.getJob(control.id).status === 'running'; i++) {
      target = west(-1.6 + .02 * Math.sin(.05 * i));
      const change = control.redirect({expectedRevision:revision, position:target});
      expect(change.status).toBe('accepted');
      revision = change.revision;
      await step(scene);
    }
    const job = scene.getJob(control.id);
    if (control.cancel()) await scene.waitJob(control.id);
    expect(job.status).toBe('succeeded');
    expect(job.result.value).toMatchObject({target, revision, targetReached:true});
    expect(job.result.value.targetError.horizontal).toBeLessThanOrEqual(.18);
    expect(job.result.value.superseded).toHaveLength(8);
    expect(find).toHaveBeenCalledTimes(1);
  } finally { f.close(); }
}, 30000);

test('displacement after an early arrival invalidates the approved destination at shared commit', async () => {
  const f = await createParallelDepot();
  const {scene, world} = f.host;
  const a = walk(scene), b = peer(scene);
  try {
    await step(scene, 15);
    a.redirect({expectedRevision:0, position:west(4.4)});
    for (let i = 0; i < 120 && a.read().phase !== 'closed'; i++) await step(scene);
    expect(world.locomotion.status(A)).toMatchObject({status:'arrived', target:west(4.4)});
    expect(world.locomotion.isBusy(B)).toBe(true);
    // Fault injection by the test host. No movement control can teleport an actor.
    world.physics.setPosition(A, west(-1.6));
    const [first, second] = await finish(scene, a, b);
    expect(first).toMatchObject({status:'failed', result:{verification:{status:'unverified'},
      value:{revision:1, target:west(4.4), targetReached:false, reason:'COHORT_POSTCONDITION_CHANGED'}}});
    expect(second.status).toBe('succeeded');
  } finally {
    scene.cancelJob(a.id);
    scene.cancelJob(b.id);
    await finish(scene, a, b);
    f.close();
  }
}, 30000);

test('a changed destination reverses one actor during a peer walk and commits exactly one undoable group', async () => {
  const f = await createParallelDepot();
  const {scene, world} = f.host;
  const positions = () => [A, B].map(id => world.physics.getPosition(id));
  const arrivals = [];
  world.events.on('locomotion.arrived', e => arrivals.push(e));
  try {
    const start = positions(), before = world.history.undoStack.length;
    const a = walk(scene), b = peer(scene);
    await step(scene, 30);
    const [atTurn, other] = positions();
    expect(atTurn[2]).toBeLessThan(start[0][2] - .3);
    expect(a.read()).toMatchObject({phase:'moving', revision:0, target:west(-1.6)});
    const target = west(4.4);
    expect(a.redirect({expectedRevision:0, position:target})).toMatchObject({status:'accepted', revision:1});
    target[2] = -5;
    expect(a.read().target).toEqual(west(4.4));
    expect(() => walk(scene)).toThrow('SCENE_BUSY');
    await step(scene, 2);
    expect(positions()[0][2]).toBeGreaterThanOrEqual(atTurn[2] - .001);
    await step(scene, 6);
    expect(positions()[0][2]).toBeGreaterThan(atTurn[2] + .01);
    expect(positions()[1][2]).toBeLessThan(other[2] - .1);
    expect(scene.getJob(b.id).status).toBe('running');
    for (let i = 0; i < 100 && world.locomotion.isBusy(A); i++) await step(scene);
    expect(world.locomotion.isBusy(A)).toBe(false);
    expect(scene.getJob(a.id)).toMatchObject({status:'running', result:null});
    expect(a.redirect({expectedRevision:1, position:west(0)}).status).toBe('closed');
    expect(world.history.undoStack.length).toBe(before);
    const [first, second] = await finish(scene, a, b);
    expect(first).toMatchObject({status:'succeeded', result:{verification:{status:'verified'},
      value:{status:'arrived', targetReached:true, target:west(4.4), revision:1,
        superseded:[{revision:0, target:west(-1.6)}]}}});
    expect(second.status).toBe('succeeded');
    expect(arrivals.filter(e => e.id === A).map(e => e.target)).toEqual([west(4.4)]);
    expect(world.history.undoStack.length).toBe(before + 1);
    const end = positions();
    expect(gap(end[0], west(4.4))).toBeLessThan(.19);
    expect(gap(end[1], east(-1.6))).toBeLessThan(.19);
    for (const [operation, expected] of [['undo', start], ['redo', end]]) {
      expect((await scene.history({operation})).value).toMatchObject({applied:true, label:'scene:actor-actions'});
      positions().forEach((p, i) => expect(gap(p, expected[i])).toBeLessThan(.08));
    }
  } finally { f.close(); }
}, 30000);

test('60 Hz identical input keeps the path and speed. A stale controller cannot redirect or cancel', async () => {
  const f = await createParallelDepot();
  const {scene, world} = f.host;
  try {
    const find = vi.spyOn(world.locomotion.navigation, 'findPath');
    const first = walk(scene);
    const control = first.handoff();
    expect(first.cancel()).toBe(false);
    expect(first.redirect({expectedRevision:0, position:west(3)}).status).toBe('closed');
    expect(control.id).toBe(first.id);
    for (let i = 0; i < 90; i++) {
      expect(control.redirect({expectedRevision:0, position:west(-1.6)})).toMatchObject({status:'kept', revision:0});
      await step(scene);
    }
    expect(world.locomotion.status(A).v).toBeGreaterThan(2);
    expect(world.physics.getPosition(A)[2]).toBeLessThan(.5);
    expect(find).toHaveBeenCalledTimes(1);
    expect(control.redirect({expectedRevision:0, position:west(4)}).status).toBe('accepted');
    expect(control.redirect({expectedRevision:0, position:west(2)}).status).toBe('stale');
    expect(control.redirect({expectedRevision:1, position:west(4.4)}).status).toBe('accepted');
    await step(scene, 10);
    expect(find).toHaveBeenCalledTimes(2);
    expect(world.locomotion.status(A).target).toEqual(west(4.4));
    expect(control.cancel()).toBe(true);
    expect(control.redirect({expectedRevision:2, position:west(0)}).status).toBe('closed');
    expect((await finish(scene, control))[0].status).toBe('cancelled');
    expect(world.locomotion.isBusy(A)).toBe(false);
    expect((await finish(scene, walk(scene, 3)))[0].status).toBe('succeeded');
  } finally { f.close(); }
}, 30000);

test('the handle accepts only empty-handed movement and cannot be enabled by a legacy command', async () => {
  const f = await createParallelDepot();
  const {scene, world} = f.host;
  try {
    expect(() => scene.startActorMovement({actor:A, position:west(1), target:'west-parcel'})).toThrow();
    expect(() => scene.interactActor({actor:A, action:'navigate', position:west(1), revisable:true})).toThrow();
    const a = walk(scene);
    for (const invalid of [{position:west(0)}, {expectedRevision:0, position:west(Infinity)},
      {expectedRevision:0, position:west(10001)}, {expectedRevision:0, position:west(0), actor:B}]) {
      expect(() => a.redirect(invalid)).toThrow();
    }
    expect(a.read().revision).toBe(0);
    expect(a.redirect({expectedRevision:0, position:west(4.4)}).status).toBe('accepted');
    expect(a.cancel()).toBe(true);
    expect((await finish(scene, a))[0]).toMatchObject({status:'cancelled', result:{
      value:{revision:1, target:west(4.4), superseded:[{revision:0, target:west(-1.6)}]}
    }});
    const pick = scene.interactActor({actor:A, action:'invoke', name:'pickup',
      source:'native-physics', target:'west-parcel', args:{}});
    expect((await finish(scene, pick))[0].status).toBe('succeeded');
    expect(() => walk(scene)).toThrow('AGENT_HANDS_FULL');
    expect(world.interactions.heldByAgent(A)).toBe('west-parcel');
    expect(world.locomotion.isBusy(A)).toBe(false);
  } finally { f.close(); }
}, 30000);

test('reset invalidates the current controller and late results cannot start motion in a new job', async () => {
  const f = await createParallelDepot();
  const {scene, world} = f.host;
  const delayed = Promise.withResolvers();
  try {
    vi.spyOn(world.navigation, 'findPath').mockReturnValueOnce(delayed.promise);
    const a = walk(scene);
    await step(scene);
    expect(a.read().phase).toBe('planning');
    world.simulation.reset();
    expect(a.read().phase).toBe('closed');
    expect(a.handoff()).toBeNull();
    expect((await finish(scene, a))[0].status).toBe('cancelled');
    const next = walk(scene, 4.4);
    delayed.resolve({reachable:true, path:[west(3.2), west(-1.6)], cost:5});
    await step(scene, 8);
    expect(a.redirect({expectedRevision:0, position:west(1)})).toEqual({status:'closed'});
    expect(a.cancel()).toBe(false);
    expect(world.physics.getPosition(A)[2]).toBeGreaterThan(3.21);
    expect((await finish(scene, next))[0].status).toBe('succeeded');
  } finally { f.close(); }
}, 30000);

test('a rejected redirection cannot report the old goal or interrupt the peer', async () => {
  const f = await createParallelDepot();
  const {scene, world} = f.host;
  try {
    const a = walk(scene), b = peer(scene);
    await step(scene, 20);
    const atTurn = world.physics.getPosition(A);
    vi.spyOn(world.navigation, 'findPath').mockResolvedValueOnce({reachable:false, reason:'NO_PATH', path:[]});
    a.redirect({expectedRevision:0, position:west(4)});
    const [first, second] = await finish(scene, a, b);
    expect(first).toMatchObject({status:'failed', result:{verification:{status:'unverified'},
      value:{target:west(4), revision:1, reason:'NO_PATH', targetReached:false}}});
    expect(world.locomotion.status(A)).toMatchObject({status:'unreachable', target:west(4)});
    expect(gap(world.physics.getPosition(A), atTurn)).toBeLessThan(.08);
    expect(second.status).toBe('succeeded');
    expect(world.locomotion.isBusy(A)).toBe(false);
  } finally { f.close(); }
}, 30000);

test('an unexpected redirect fault rolls both actors back and releases movement ownership', async () => {
  const f = await createParallelDepot();
  const {scene, world} = f.host;
  try {
    const before = world.history.undoStack.length;
    const start = [A,B].map(id => world.physics.getPosition(id));
    const a = walk(scene), b = peer(scene);
    await step(scene, 30);
    vi.spyOn(world.navigation, 'findPath').mockRejectedValueOnce(new Error('TEST_NAV_FAULT'));
    expect(a.redirect({expectedRevision:0, position:west(4)}).status).toBe('accepted');
    const failed = await finish(scene, a, b);
    expect(failed.map(j => j.status)).toEqual(['failed','failed']);
    for (const [i, id] of [A,B].entries()) {
      expect(failed[i].result.verification.status).not.toBe('verified');
      expect(gap(world.physics.getPosition(id), start[i])).toBeLessThan(.08);
      expect(world.locomotion.isBusy(id)).toBe(false);
    }
    expect(world.history.undoStack.length).toBe(before);
    expect(a.read().phase).toBe('closed');
    expect((await finish(scene, walk(scene, 2), peer(scene, 2))).map(j => j.status)).toEqual(['succeeded','succeeded']);
  } finally { f.close(); }
}, 30000);
