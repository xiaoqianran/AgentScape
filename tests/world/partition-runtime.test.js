import { expect, it, vi } from 'vitest';
import { AnimationClip, Group, Quaternion, Vector3 } from 'three';
import { VisualChunkStream } from '../../modules/rendering/spatial/VisualChunkStream.js';
import { WorldPartition } from '../../modules/world/runtime/spatial/WorldPartition.js';
import { WorldRuntime } from '../../modules/world/runtime/WorldRuntime.js';
import { WorldNpcSystem } from '../../modules/world/runtime/WorldNpcSystem.js';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';
import { AnimationSystem } from '../../modules/world/runtime/systems/AnimationSystem.js';
import { PhysicsSystem } from '../../modules/world/runtime/systems/PhysicsSystem.js';

function fixture() {
  const store = new ObjectStore();
  const focus = new Group(), actor = new Group();
  actor.position.x = 100;
  store.add('agent_01', { object: focus });
  store.add('actor', { object: actor });
  return { store, focus, actor, partition: new WorldPartition(), partitionRadius: 10,
    activeEntityIds: WorldRuntime.prototype.activeEntityIds };
}

it('coalesces Three mutations, resumes animation and releases removed records without full scans', () => {
  const w = fixture(), animation = new AnimationSystem(w);
  w.actor.animations = [new AnimationClip('Idle', 10, [])];
  const step = () => animation.update(1, w.activeEntityIds());
  step();
  expect(animation.entries.size).toBe(0);
  const upsert = vi.spyOn(w.partition, 'upsert');
  const list = vi.spyOn(w.store, 'list'), entries = vi.spyOn(w.store, 'entries');
  step();
  expect(upsert).not.toHaveBeenCalled();
  w.actor.position.set(1, 2, 3);
  step();
  expect(upsert).toHaveBeenCalledTimes(1);
  const mixer = animation.entries.get('actor').mixer;
  w.actor.position.x = 100;
  step();
  expect(mixer.time).toBe(1);
  w.focus.position.x = 100;
  step();
  expect(mixer.time).toBe(2);
  w.store.delete('actor');
  expect(animation.entries.size).toBe(0);
  expect(Object.getOwnPropertyDescriptor(w.actor.position, 'x').value).toBe(100);
  expect(list).not.toHaveBeenCalled();
  expect(entries).not.toHaveBeenCalled();
  w.store.add('actor', { object: new Group() });
  expect(w.activeEntityIds().has('actor')).toBe(false);
  w.partitionTracker.dispose();
  animation.dispose();
});

it('pins pending routes and streams the focus cell before its neighbors', async () => {
  const w = fixture(), parent = new Group(), release = vi.fn();
  w.locomotion = { pendingRoutes: new Map([['actor', {}]]) };
  w.partitionStream = new VisualChunkStream({ parent, release, concurrency: 1, maxChunks: 1,
    load: async key => Object.assign(new Group(), { name: key }) });
  expect(w.activeEntityIds().has('actor')).toBe(true);
  await Promise.resolve();
  expect(parent.children[0].name).toBe('0,0');
  w.focus.position.x = -50;
  w.locomotion.pendingRoutes.clear();
  expect(w.activeEntityIds().has('actor')).toBe(false);
  await Promise.resolve();
  expect(parent.children[0].name).toBe('-4,0');
  w.store.clear();
  w.activeEntityIds();
  expect(release).toHaveBeenCalledTimes(2);
  w.partitionStream.dispose();
});

it('throttles distant decisions without delaying memory expiry or reentry', () => {
  const state = { config: { enabled: true, goal: { kind: 'patrol' }, memoryTicks: 2 },
    memory: { ageTicks: 0 }, delay: 0 };
  const npc = { world: { ready: true, locomotion: {} }, configured: new Set(['actor']),
    entries: () => [['actor', {}]], pending: new Map(), teams: { update() {} },
    stateFor: () => state, resolveResourceWaits() {}, updateAutoRecovery() {},
    scheduler: { run: vi.fn() } };
  for (const tick of [1, 2, 8, 9])
    WorldNpcSystem.prototype.update.call(npc, new Set(tick === 9 ? ['actor'] : []), tick);
  expect(npc.scheduler.run.mock.calls.map(([entries]) => entries.length)).toEqual([0,0,1,1]);
  expect(state.memory).toBeNull();
});

it('skips only unchanged remote sleeping poses and resumes scene writes on entry', () => {
  const object = new Group(), store = new ObjectStore();
  store.add('actor', { object });
  const pose = { position: [0,0,0], rotation: [0,0,0,1] };
  const physics = { solverEnabled: true, rootWorldPosition: new Vector3(), rootRotation: new Quaternion(),
    entries: new Map([['actor', { parts: new Map(), lastPosition: new Vector3(), lastRotation: new Quaternion() }]]),
    backend: { bodyType: () => 'dynamic', bodyPose: () => pose, bodyMotion: () => ({ sleeping: true }) } };
  const update = vi.spyOn(object, 'updateMatrixWorld');
  const write = ids => PhysicsSystem.prototype.writeback.call(physics, store, new Set(ids));
  write([]);
  expect(update).not.toHaveBeenCalled();
  pose.position[0] = 5;
  write([]);
  expect(object.position.x).toBe(5);
  write(['actor']);
  expect(update).toHaveBeenCalledTimes(2);
});
