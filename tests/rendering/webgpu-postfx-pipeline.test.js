import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WebGpuPostFxPipeline,
  normalizeWebGpuPostFxOptions,
  supportsWebGpuPostFx
} from '../../modules/rendering/WebGpuPostFxPipeline.js';

describe('WebGpuPostFxPipeline', () => {
  beforeEach(()=>vi.stubGlobal('Image',class {}));
  afterEach(()=>vi.unstubAllGlobals());
  it('enables the GTAO + Bloom + SMAA chain only for a WebGPU backend', () => {
    const webgpuRenderer = {
      backend:{ isWebGPUBackend:true },
      toneMapping:THREE.ACESFilmicToneMapping,
      outputColorSpace:THREE.SRGBColorSpace
    };
    const webglRenderer = { backend:{ isWebGLBackend:true } };

    expect(supportsWebGpuPostFx(webgpuRenderer)).toBe(true);
    expect(supportsWebGpuPostFx(webglRenderer)).toBe(false);

    const pipeline = new WebGpuPostFxPipeline({
      renderer:webgpuRenderer,
      scene:new THREE.Scene(),
      camera:new THREE.PerspectiveCamera()
    });

    expect(pipeline.diagnostics()).toEqual({
      enabled:true,
      backend:'webgpu',
      effects:['gtao','bloom','smaa']
    });
    expect(pipeline.scenePass).toBeTruthy();
    expect(pipeline.scenePass.options.samples).toBe(0);
    expect(pipeline.aoNode.resolutionScale).toBe(1);
    expect(pipeline.aoNode.samples.value).toBe(24);
    pipeline.dispose();
  });

  it('supports explicit effect opt-outs without creating a second renderer path', () => {
    const options = normalizeWebGpuPostFxOptions({
      ao:false,
      bloom:{ strength:0.3, threshold:1.2 },
      fxaa:false
    });

    expect(options.ao.enabled).toBe(false);
    expect(options.bloom).toMatchObject({ enabled:true, strength:0.3, threshold:1.2 });
    expect(options.fxaa.enabled).toBe(false);
    expect(options.antialias).toBe('none');
    expect(normalizeWebGpuPostFxOptions({fxaa:true}).antialias).toBe('fxaa');
    expect(normalizeWebGpuPostFxOptions({antialias:'smaa'}).antialias).toBe('smaa');
  });

  it('normalizes non-finite effect numbers back to defaults so NaN/Infinity never reach the GPU', () => {
    const options = normalizeWebGpuPostFxOptions({
      ao:{ resolutionScale:Number.NaN, samples:Number.POSITIVE_INFINITY, radius:'high' },
      bloom:{ strength:Number.NaN, threshold:Number.NEGATIVE_INFINITY }
    });
    expect(options.ao).toMatchObject({ enabled:true, resolutionScale:1, radius:0.45, samples:24 });
    expect(options.bloom).toMatchObject({ enabled:true, strength:0.18, radius:0.25, threshold:1.05 });

    const pipeline = new WebGpuPostFxPipeline({
      renderer:{ backend:{ isWebGPUBackend:true } },
      scene:new THREE.Scene(),
      camera:new THREE.PerspectiveCamera(),
      options:{ ao:{ radius:Number.NaN }, bloom:{ strength:Number.POSITIVE_INFINITY } }
    });
    expect(Number.isFinite(pipeline.aoNode.radius.value)).toBe(true);
    expect(pipeline.aoNode.radius.value).toBe(0.45);
    pipeline.dispose();
  });

  it('makes dispose idempotent without touching released resources twice', () => {
    const pipeline = new WebGpuPostFxPipeline({
      renderer:{ backend:{ isWebGPUBackend:true } },
      scene:new THREE.Scene(),
      camera:new THREE.PerspectiveCamera()
    });
    const scenePass = pipeline.scenePass;
    const aa=pipeline.antialiasNode, input=pipeline.antialiasInput;
    const aaDispose=vi.spyOn(aa,'dispose'), inputDispose=vi.spyOn(input,'dispose');
    pipeline.dispose();
    expect(aaDispose).toHaveBeenCalledOnce();
    expect(inputDispose).toHaveBeenCalledOnce();
    expect(pipeline.scenePass).toBeNull();
    expect(pipeline.pipeline).toBeNull();
    expect(pipeline.enabled).toBe(false);
    expect(() => pipeline.dispose()).not.toThrow();
    expect(pipeline.render()).toBe(false);
    expect(scenePass.disposed ?? true).toBe(true);
  });

  it('stays disabled on the WebGL2 fallback backend', () => {
    const pipeline = new WebGpuPostFxPipeline({
      renderer:{ backend:{ isWebGLBackend:true } },
      scene:new THREE.Scene(),
      camera:new THREE.PerspectiveCamera()
    });

    expect(pipeline.enabled).toBe(false);
    expect(pipeline.pipeline).toBeNull();
    expect(pipeline.render()).toBe(false);
    expect(pipeline.diagnostics()).toEqual({
      enabled:false,
      backend:'unsupported',
      effects:['gtao','bloom','smaa']
    });
  });
});
