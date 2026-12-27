import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { Group } from 'three';
import { WorldRuntime } from '../../modules/world/runtime/WorldRuntime.js';
import { createRuntimeAssets } from '../../modules/asset/RuntimeAssets.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';
import { createHeadlessWorld } from '../../sdk/runtime/src/index.js';
import { createRapierPhysics } from '../../sdk/runtime/src/rapier.js';

describe('headless world profile', () => {
  it('opens a full renderer-free world with real convex navigation and physics in a guarded Node process', async () => {
    await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import {assertNoThreeImports,assertRestoredObjects} from './sdk/runtime/test/forbid-three.mjs';
      const {createHeadlessWorld}=await import('./sdk/runtime/src/index.js');
      const {createRapierPhysics}=await import('./sdk/runtime/src/rapier.js');
      const {createRecastNavigation}=await import('./sdk/runtime/src/recast.js');
      const {createBlankHeadlessWorld}=await import('./modules/world/runtime/HeadlessHost.js');
      const hull={shape:'convexHull',translation:[8,0,8],vertices:[0,0,0,1,0,0,0,1,0,0,0,1]};
      const options={physicsFactory:createRapierPhysics,navigationBackendFactory:createRecastNavigation,environmentFactory(){
        const environment=createBlankHeadlessWorld();
        const colliders=[...environment.colliders,hull];return {...environment,colliders,navigationColliders:colliders};
      }};
      const world=createHeadlessWorld(options),restored=createHeadlessWorld(options);
      try {
        await world.init();
        await world.spawn('cup',{id:'cup',position:[0,2,0]});
        world.commands.transform('cup',{quaternion:[0,Math.SQRT1_2,0,Math.SQRT1_2]});
        assert.deepEqual(world.queries.getObjectInfo('cup').rotation,[0,90,0]);
        for(let i=0;i<150;i++)world.simulation.step();
        const snapshot=world.snapshot();assert.ok(Math.abs(snapshot.objects[0].transform.position[1])<.05);
        await restored.init();await restored.restore(snapshot);
        assertRestoredObjects(restored.snapshot().objects,snapshot.objects);
        const route=await restored.navigation.findPath([-3,0,-3],[3,0,-3]);
        assert.equal(route.reachable,true);assert.ok(restored.navigation.lastBuild.nativeColliderCount>=2);
      } finally {restored.dispose();world.dispose()}
      assertNoThreeImports();
    `]);
  }, 30000);

  it('shares Engine mutation, history and body behaviour under the same solver', async () => {
    const engine = new WorldRuntime({ assetModule:createRuntimeAssets(), environmentFactory:createBlankWorld });
    const slim = createHeadlessWorld({ physicsFactory:createRapierPhysics });
    async function journey(world) {
      try {
        await world.init();
        await world.mutate('add cup', () => world.commands.spawn('cup', { id:'c', position:[0,2,0] }));
        await world.mutate('move cup', () => world.commands.transform('c', { position:[1,1,0] }));
        const result = () => ({ revision:world.revision, object:world.snapshot().objects[0], tick:world.simulation.tick });
        const moved = result();
        await world.history.undo();
        const undone = result();
        await world.history.redo();
        for (let i=0; i<120; i++) world.simulation.step();
        return { moved, undone, stepped:result() };
      } finally { world.dispose(); }
    }
    expect(engine.mutate).toBe(slim.mutate);
    const [baseline, candidate] = await Promise.all([journey(engine), journey(slim)]);
    expect(candidate).toEqual(baseline);
    expect(candidate.undone.object.transform.position).toEqual([0,2,0]);
    expect(Math.abs(candidate.stepped.object.transform.position[1])).toBeLessThan(0.05);
  });

  it('disposing during initialization releases the late environment once, not borrowed assets', async () => {
    let resolveEnvironment, entered;
    const started = new Promise(resolve => { entered=resolve; });
    const assetModule = createRuntimeAssets();
    const loaderDispose = vi.spyOn(assetModule.loader.gltfLoader, 'dispose');
    const environment = { root:new Group(), colliders:[], dispose:vi.fn() };
    const world = createHeadlessWorld({ assetModule, environmentFactory:() => {
      entered(); return new Promise(resolve => { resolveEnvironment=resolve; });
    } });
    const pending = world.init();
    await started;
    world.dispose();
    resolveEnvironment(environment);
    await expect(pending).rejects.toMatchObject({ code:'WORLD_RUNTIME_DISPOSED' });
    world.dispose();
    expect(environment.dispose).toHaveBeenCalledTimes(1);
    expect(loaderDispose).not.toHaveBeenCalled();
    expect(world.store.list()).toHaveLength(0);
  });

  it('does not commit a cancelled spawn, and never reports a solver or route by default', async () => {
    const world = createHeadlessWorld();
    try {
      await world.init();
      const controller = new AbortController();
      controller.abort();
      await expect(world.mutate('cancel', () => world.commands.spawn('cup',{id:'c', signal:controller.signal}))).rejects.toMatchObject({name:'AbortError'});
      expect(world.revision).toBe(0);
      expect(world.store.has('c')).toBe(false);
      expect(world.physics.profile()).toMatchObject({ identity:'transform', solverEnabled:false });
      expect(await world.navigation.findPath([0,0,0],[1,0,0])).toMatchObject({ reachable:false, reason:'NAVIGATION_PROVIDER_REQUIRED' });
    } finally { world.dispose(); }
  });
});
