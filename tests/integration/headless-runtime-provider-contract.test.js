import { describe, expect, it, vi } from 'vitest';
import { createRuntimeAssets } from '../../modules/asset/RuntimeAssets.js';
import { physicsForBackend } from '../../sdk/runtime/src/physics-host.js';
import { TransformPhysicsBackend } from '../../modules/physics/PhysicsBackend.js';
import { createHeadlessWorld } from '../../sdk/runtime/src/index.js';

describe('headless provider factory contracts', () => {
  it('rejects invalid physics before initialization and preserves borrowed assets', () => {
    const assets=createRuntimeAssets(), invalid={profile:vi.fn(),dispose:vi.fn()};
    const disposeAssets=vi.spyOn(assets.loader.gltfLoader,'dispose');
    try {
      expect(()=>createHeadlessWorld({assetModule:assets,physicsFactory:()=>invalid})).toThrowError(
        expect.objectContaining({code:'RUNTIME_PROVIDER_INVALID',message:expect.stringContaining('physicsFactory')})
      );
      expect(invalid.profile).not.toHaveBeenCalled();
      expect(invalid.dispose).toHaveBeenCalledTimes(1);
      expect(disposeAssets).not.toHaveBeenCalled();
    } finally { assets.loader.gltfLoader.dispose(); }
  });
  it('rejects incomplete native backends before a solver world exists', async () => {
    const backend=new TransformPhysicsBackend(), dispose=vi.spyOn(backend,'dispose');
    backend.supportsExecutionMode=null;
    expect(()=>physicsForBackend(backend)).toThrowError(expect.objectContaining({
      code:'RUNTIME_PROVIDER_INVALID',message:expect.stringContaining('supportsExecutionMode')
    }));
    expect(dispose).not.toHaveBeenCalled();
    const world=createHeadlessWorld({physicsFactory:()=>physicsForBackend(new TransformPhysicsBackend())});
    try { await world.init(); expect(world.simulation.step().tick).toBe(1); } finally { world.dispose(); }
  });
  it('validates navigation lazily and releases a failed installation once', async () => {
    const invalid={profile:vi.fn(),dispose:vi.fn()};
    const factory=vi.fn(()=>invalid);
    const world=createHeadlessWorld({navigationBackendFactory:factory});
    const disposePhysics=vi.spyOn(world.physics,'dispose');
    expect(factory).not.toHaveBeenCalled();
    await expect(world.init()).rejects.toMatchObject({code:'RUNTIME_PROVIDER_INVALID',message:expect.stringContaining('navigationBackendFactory')});
    expect(world.ready).toBe(false);
    expect(world.store.list()).toHaveLength(0);
    expect(world.revision).toBe(0);
    world.dispose();
    expect(factory).toHaveBeenCalledTimes(1);
    expect(invalid.profile).not.toHaveBeenCalled();
    expect(invalid.dispose).toHaveBeenCalledTimes(1);
    expect(disposePhysics).toHaveBeenCalledTimes(1);
  });
});
