import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { AssetRegistry } from '../../modules/asset/registry/AssetRegistry.js';
import { AssetLoader } from '../../modules/asset/loading/AssetLoader.js';
import { disposeObject3D } from '../../modules/rendering/disposeObject3D.js';

const manifest = (overrides = {}) => ({
  id:'fixture',
  type:'object',
  source:{ kind:'builtin' },
  actions:['move'],
  ...overrides
});

describe('AssetLoader', () => {
  it('uses the robot headless proxy without changing its canonical manifest',async()=>{
    const registry=new AssetRegistry(),gltfLoader={loadScene:vi.fn(async()=>new THREE.Group())};
    const loader=new AssetLoader({registry,gltfLoader,headless:true});
    const loaded=await loader.instantiate('agent');
    expect(gltfLoader.loadScene).not.toHaveBeenCalled();
    expect(loaded.object.getObjectByName('HoldAnchor')).toBeTruthy();
    expect(loaded.manifest.source).toEqual({kind:'builtin'});
    expect(registry.getManifest('agent')).toEqual(loaded.manifest);
    const browserLoader=new AssetLoader({registry,gltfLoader,headless:false});
    const visual=await browserLoader.instantiate('agent');
    expect(gltfLoader.loadScene).toHaveBeenCalledWith('/assets/agent-robot.glb');
    expect(visual.manifest.source).toEqual({kind:'builtin'});
    disposeObject3D(loaded.object);disposeObject3D(visual.object);
  });

  it('resolves only bundled visuals under the host base without changing saved manifests', async () => {
    const registry = new AssetRegistry();
    const gltfLoader = { loadScene:vi.fn(async () => new THREE.Group()) };
    const loader = new AssetLoader({ registry, gltfLoader, headless:false, assetBaseUrl:'https://example.test/my-world' });
    const visual = await loader.instantiate('agent');
    expect(gltfLoader.loadScene).toHaveBeenCalledWith('https://example.test/my-world/assets/agent-robot.glb');
    expect(visual.manifest.source).toEqual({kind:'builtin'});
    disposeObject3D(visual.object);
    const custom = new AssetRegistry({manifests:{fixture:manifest({source:{kind:'glb', url:'/custom.glb'}})}});
    const customLoader = new AssetLoader({registry:custom, gltfLoader, headless:false, assetBaseUrl:'https://example.test/my-world/'});
    const other = await customLoader.instantiate('fixture');
    expect(gltfLoader.loadScene).toHaveBeenCalledWith('/custom.glb');
    disposeObject3D(other.object);
  });

  it('materializes through a registered factory and attaches asset metadata', async () => {
    const registry = new AssetRegistry({ manifests:{ fixture:manifest() } });
    const loader = new AssetLoader({ registry, factories:{} });
    loader.registerFactory('fixture', async () => new THREE.Group());

    const { object, manifest:loadedManifest } = await loader.instantiate('fixture');
    expect(object.userData.assetId).toBe('fixture');
    expect(object.userData.manifest.id).toBe('fixture');
    expect(loadedManifest.id).toBe('fixture');
  });

  it('disposes an invalid materialized object when required nodes are missing', async () => {
    const registry = new AssetRegistry({
      manifests:{ fixture:manifest({ requiredNodes:['RequiredNode'] }) }
    });
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshBasicMaterial();
    const disposeGeometry = vi.spyOn(geometry, 'dispose');
    const disposeMaterial = vi.spyOn(material, 'dispose');
    const loader = new AssetLoader({ registry, factories:{
      fixture:async () => {
        const group = new THREE.Group();
        group.add(new THREE.Mesh(geometry, material));
        return group;
      }
    } });

    await expect(loader.instantiate('fixture')).rejects.toThrow(/missing required GLB nodes/i);
    expect(disposeGeometry).toHaveBeenCalledOnce();
    expect(disposeMaterial).toHaveBeenCalledOnce();
  });
});
