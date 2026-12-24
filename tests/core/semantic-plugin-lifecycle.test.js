import { it, expect } from 'vitest';
import { Scene, Group } from 'three';
import { attach } from '../../sdk/typescript/src/core.js';

it('rolls back scoped registrations when an install throws without touching host objects', () => {
  const scene = new Scene(), item = new Group(), world = attach(scene), seen = [];
  scene.add(item);
  expect(() => world.use((w, _, scope) => {
    scope.defer(w.subscribe(event => seen.push(event.type)));
    scope.defer(w.register(item, { id: 'item' }));
    scope.defer(w.registerAction('item', 'read', () => 'ok'));
    throw new Error('bad setup');
  })).toThrow('bad setup');
  expect(world.inspect('item')).toBeNull();
  expect(seen).toEqual(['entity.registered','action.registered','action.unregistered','entity.unregistered']);
  world.register(item); // leaked observer would see this
  expect(seen).toHaveLength(4);
  expect(item.parent).toBe(scene);
  world.dispose();
});

it('disposes in reverse order exactly once, running all cleanups after an error', () => {
  const world = attach(new Scene()), calls = [];
  let captured;
  const off = world.use({ install(_w, _, scope) {
    captured = scope;
    scope.defer(() => calls.push(1));
    scope.defer(() => { calls.push(2); throw new Error('teardown'); });
    return { dispose() { calls.push(3); } };
  } });
  expect(() => captured.defer(() => {})).toThrow('during installation');
  expect(() => off()).toThrow('teardown');
  expect(off()).toBe(false);
  world.dispose();
  expect(calls).toEqual([3,2,1]);
});

it('protects disposal against reentrant installs, disposal and registration', () => {
  const world = attach(new Scene()), order=[];
  world.use(() => () => order.push('first'));
  world.use(() => () => {
    world.dispose();
    expect(() => world.use(() => {})).toThrow('DISPOSED');
    expect(() => world.register(new Group())).toThrow('DISPOSED');
    order.push('second');
  });
  world.dispose();
  expect(order).toEqual(['second','first']);
});

it('preserves the install error and any cleanup error, and refuses invalid teardown', () => {
  const world = attach(new Scene()), original = Error('install'), cleanup = Error('cleanup');
  let error;
  try { world.use((_w, _, scope) => { scope.defer(() => { throw cleanup; }); throw original; }); }
  catch (e) { error = e; }
  expect(error.errors).toEqual([original, cleanup]);
  expect(() => world.use(() => 42)).toThrow('synchronous teardown');
  world.dispose();
});

it('rejects promise-valued lifecycle hooks synchronously and still releases handles', async () => {
  const world = attach(new Scene()), events=[];
  expect(() => world.use((_w, _, scope) => {
    scope.defer(() => events.push('install cleanup'));
    return Promise.reject(Error('async install'));
  })).toThrow('must be synchronous');
  const off=world.use((_w, _, scope) => {
    scope.defer(() => events.push('sibling cleanup'));
    return () => Promise.reject(Error('async cleanup'));
  });
  expect(() => off()).toThrow('must be synchronous');
  await new Promise(resolve => setTimeout(resolve, 0)); // unhandled rejections fail Vitest
  expect(events).toEqual(['install cleanup','sibling cleanup']);
  world.dispose();
});
