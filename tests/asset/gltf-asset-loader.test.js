import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { GltfAssetLoader } from '../../modules/asset/loading/GltfAssetLoader.js';

describe('GltfAssetLoader', () => {
  it('keeps glTF animations on the returned scene', async () => {
    const scene = new THREE.Group();
    const animations = [new THREE.AnimationClip('open', 1, [])];
    const loader = { loadAsync:vi.fn(async () => ({ scene, animations })) };
    const gltf = new GltfAssetLoader({ loader });

    const loaded = await gltf.loadScene('cabinet.glb');

    expect(loader.loadAsync).toHaveBeenCalledWith('cabinet.glb');
    expect(loaded).toBe(scene);
    expect(loaded.animations).toEqual(animations);
  });

  it('only activates a deferred renderer for an actual KTX2 requirement',async()=>{
    const scene=new THREE.Group();
    const loader={loadAsync:vi.fn().mockRejectedValueOnce(new Error('THREE.GLTFLoader: setKTX2Loader must be called before loading KTX2 textures')).mockResolvedValueOnce({scene}).mockRejectedValueOnce(new Error('missing asset'))};
    const gltf=new GltfAssetLoader({loader});
    gltf.ensureRenderer=vi.fn(async()=>{});
    expect(await gltf.loadScene('compressed.glb')).toBe(scene);
    expect(gltf.ensureRenderer).toHaveBeenCalledOnce();
    expect(loader.loadAsync).toHaveBeenCalledTimes(2);
    await expect(gltf.loadScene('missing.glb')).rejects.toThrow('missing asset');
    expect(gltf.ensureRenderer).toHaveBeenCalledOnce();
  });

  it('wires Meshopt eagerly and KTX2 only after a renderer is available', () => {
    const loader = {
      loadAsync:vi.fn(),
      setMeshoptDecoder:vi.fn(),
      setKTX2Loader:vi.fn()
    };
    const ktx2 = {
      setTranscoderPath:vi.fn(function () { return this; }),
      detectSupport:vi.fn(function () { return this; }),
      dispose:vi.fn()
    };
    const renderer = {};
    const gltf = new GltfAssetLoader({
      loader,
      meshoptDecoder:'meshopt',
      ktx2TranscoderPath:'/basis/',
      ktx2LoaderFactory:() => ktx2
    });

    expect(loader.setMeshoptDecoder).toHaveBeenCalledWith('meshopt');
    expect(loader.setKTX2Loader).not.toHaveBeenCalled();
    expect(gltf.configureRenderer(renderer)).toBe(true);
    expect(ktx2.setTranscoderPath).toHaveBeenCalledWith('/basis/');
    expect(ktx2.detectSupport).toHaveBeenCalledWith(renderer);
    expect(loader.setKTX2Loader).toHaveBeenCalledWith(ktx2);

    gltf.dispose();
    expect(ktx2.dispose).toHaveBeenCalledOnce();
  });

  it('keeps the working decoder after failed renderer setup and releases replacements once', () => {
    const loader = { loadAsync: vi.fn(), setKTX2Loader: vi.fn() };
    const makeDecoder = () => ({
      setTranscoderPath: vi.fn(), detectSupport: vi.fn(), dispose: vi.fn()
    });
    const first = makeDecoder(), failed = makeDecoder(), replacement = makeDecoder();
    failed.detectSupport.mockImplementation(() => { throw new Error('unsupported renderer'); });
    const factory = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(failed)
      .mockReturnValueOnce(replacement);
    const gltf = new GltfAssetLoader({ loader, ktx2LoaderFactory: factory });

    gltf.configureRenderer({});
    expect(() => gltf.configureRenderer({})).toThrow('unsupported renderer');
    expect(failed.dispose).toHaveBeenCalledOnce();
    expect(first.dispose).not.toHaveBeenCalled();
    expect(loader.setKTX2Loader).toHaveBeenLastCalledWith(first);

    gltf.configureRenderer({});
    expect(first.dispose).toHaveBeenCalledOnce();
    expect(loader.setKTX2Loader).toHaveBeenLastCalledWith(replacement);
    gltf.dispose();
    gltf.dispose();
    expect(loader.setKTX2Loader).toHaveBeenLastCalledWith(null);
    expect(replacement.dispose).toHaveBeenCalledOnce();
  });

  it('rejects glTF files without a default scene', async () => {
    const loader = { loadAsync:vi.fn(async () => ({ scenes:[] })) };
    const gltf = new GltfAssetLoader({ loader });
    await expect(gltf.loadScene('invalid.glb')).rejects.toThrow(/no default scene/i);
  });
});
