import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assertEmbeddedGLB } from '../model/AssetInputContracts.js';

export class GltfAssetLoader {
  constructor({
    loader = new GLTFLoader(),
    meshoptDecoder = MeshoptDecoder,
    ktx2TranscoderPath = '/basis/',
    ktx2LoaderFactory = () => new KTX2Loader()
  } = {}) {
    if (!loader || typeof loader.loadAsync !== 'function') {
      throw new TypeError('GltfAssetLoader requires a GLTF-compatible loader');
    }
    if (typeof ktx2LoaderFactory !== 'function') throw new TypeError('GltfAssetLoader ktx2LoaderFactory must be a function');
    this.loader = loader;
    this.ktx2TranscoderPath = ktx2TranscoderPath;
    this.ktx2LoaderFactory = ktx2LoaderFactory;
    this.ktx2Loader = null;
    this.ensureRenderer = null;
    this.loader.setMeshoptDecoder?.(meshoptDecoder);
  }


  configureRenderer(renderer) {
    if (!renderer) throw new TypeError('GltfAssetLoader.configureRenderer requires a renderer');
    if (typeof this.loader.setKTX2Loader !== 'function' || !this.ktx2TranscoderPath) return false;
    const previous = this.ktx2Loader;
    const next = this.ktx2LoaderFactory();
    try {
      next.setTranscoderPath(this.ktx2TranscoderPath);
      next.detectSupport(renderer);
      this.loader.setKTX2Loader(next);
    } catch (error) {
      if (next !== previous) next.dispose?.();
      throw error;
    }
    this.ktx2Loader = next;
    if (previous !== next) previous?.dispose?.();
    return true;
  }

  async withRendererFallback(load){
    try{return await load();}
    catch(error){
      if(!this.ensureRenderer || !String(error?.message).includes('setKTX2Loader must be called before loading KTX2 textures'))throw error;
      await this.ensureRenderer();
      return load();
    }
  }

  async load(url) {
    const gltf = await this.withRendererFallback(()=>this.loader.loadAsync(url));
    if (!gltf?.scene) throw new Error(`GLTF has no default scene: ${url}`);
    return gltf;
  }

  async loadScene(url) {
    const gltf = await this.load(url);
    gltf.scene.animations = [...(gltf.animations || [])];
    return gltf.scene;
  }

  async loadBytes(bytes) {
    if (!globalThis.document && !globalThis.createImageBitmap && assertEmbeddedGLB(bytes).images?.length) throw Object.assign(new Error('Headless texture decoder unavailable'), { code: 'HEADLESS_TEXTURE_DECODER_UNAVAILABLE' });
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const gltf = await this.withRendererFallback(()=>this.loader.parseAsync(buffer, ''));
    if (!gltf?.scene) throw new Error('GLTF has no default scene');
    gltf.scene.animations = [...(gltf.animations || [])];
    return gltf.scene;
  }

  dispose() {
    if (!this.ktx2Loader) return;
    this.loader.setKTX2Loader(null);
    this.ktx2Loader.dispose?.();
    this.ktx2Loader = null;
  }
}
