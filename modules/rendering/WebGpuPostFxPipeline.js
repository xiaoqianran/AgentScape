import { RenderPipeline } from 'three/webgpu';
import { convertToTexture, mrt, normalView, output, pass, renderOutput, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { fxaa } from 'three/examples/jsm/tsl/display/FXAANode.js';
import { smaa } from 'three/examples/jsm/tsl/display/SMAANode.js';
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js';
import {createVolumetricClouds,CLOUD_STEPS} from './VolumetricClouds.js';

const DEFAULT_OPTIONS = Object.freeze({
  ao: Object.freeze({
    enabled: true,
    resolutionScale: 1,
    radius: 0.45,
    thickness: 1,
    distanceExponent: 1,
    distanceFallOff: 1,
    scale: 1,
    samples: 24
  }),
  bloom: Object.freeze({
    enabled: true,
    strength: 0.18,
    radius: 0.25,
    threshold: 1.05
  }),
  fxaa: Object.freeze({ enabled: true })
});

const effectOptions = (defaults, value) => {
  if (value === false) return { ...defaults, enabled: false };
  if (value === true || value == null) return { ...defaults };
  const merged = { ...defaults, ...value, enabled: value.enabled !== false };
  for (const [key, fallback] of Object.entries(defaults)) {
    if (typeof fallback === 'number' && (typeof merged[key] !== 'number' || !Number.isFinite(merged[key]))) {
      merged[key] = fallback;
    }
  }
  return merged;
};

export function normalizeWebGpuPostFxOptions(options = {}) {
  // Legacy explicit FXAA options continue to select FXAA or no AA.
  const antialias = ['smaa','fxaa','none'].includes(options.antialias) ? options.antialias
    : options.fxaa == null ? 'smaa' : effectOptions(DEFAULT_OPTIONS.fxaa, options.fxaa).enabled ? 'fxaa' : 'none';
  return {
    antialias,
    ao: effectOptions(DEFAULT_OPTIONS.ao, options.ao),
    bloom: effectOptions(DEFAULT_OPTIONS.bloom, options.bloom),
    fxaa: {enabled:antialias === 'fxaa'}
  };
}

export function supportsWebGpuPostFx(renderer) {
  return renderer?.backend?.isWebGPUBackend === true;
}

export class WebGpuPostFxPipeline {
  constructor({ renderer, scene, camera, options = {} } = {}) {
    if (!renderer) throw new TypeError('WebGpuPostFxPipeline requires a renderer');
    if (!scene) throw new TypeError('WebGpuPostFxPipeline requires a scene');
    if (!camera) throw new TypeError('WebGpuPostFxPipeline requires a camera');

    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.options = normalizeWebGpuPostFxOptions(options);
    this.enabled = supportsWebGpuPostFx(renderer);
    this.pipeline = null;
    this.scenePass = null;
    this.aoNode = null;
    this.bloomNode = null;
    this.antialiasNode = null;
    this.antialiasInput = null;
    this.cloudSource=null;this.clouds=null;

    if (this.enabled) this.build();
  }

  build() {
    const scenePass = pass(this.scene, this.camera, { samples:0 });
    // Normal/depth attachments are needed only by GTAO. Keep its depth pass single-sampled.
    if (this.options.ao.enabled) scenePass.setMRT(mrt({ output, normal: normalView }));

    const sceneColor = scenePass.getTextureNode('output');
    let composite = sceneColor;

    if (this.options.ao.enabled) {
      const settings = this.options.ao;
      const aoNode = ao(scenePass.getTextureNode('depth'), scenePass.getTextureNode('normal'), this.camera);
      aoNode.resolutionScale = settings.resolutionScale;
      aoNode.radius.value = settings.radius;
      aoNode.thickness.value = settings.thickness;
      aoNode.distanceExponent.value = settings.distanceExponent;
      aoNode.distanceFallOff.value = settings.distanceFallOff;
      aoNode.scale.value = settings.scale;
      aoNode.samples.value = settings.samples;
      const visibility = aoNode.getTextureNode().r;
      composite = composite.mul(vec4(vec3(visibility), 1));
      this.aoNode = aoNode;
    }

    if (this.options.bloom.enabled) {
      const settings = this.options.bloom;
      this.bloomNode = bloom(sceneColor, settings.strength, settings.radius, settings.threshold);
      composite = composite.add(this.bloomNode);
    }

    if(this.cloudSource){
      this.clouds=createVolumetricClouds({depthNode:scenePass.getTextureNode('depth'),camera:this.camera,settings:this.cloudSource});
      composite=this.clouds.composite(composite);
    }

    const pipeline = new RenderPipeline(this.renderer);
    if (this.options.antialias === 'smaa') {
      // SMAA operates before the final color-space transform.
      this.antialiasInput = convertToTexture(composite,null,null,{depthBuffer:false});
      this.antialiasNode = smaa(this.antialiasInput);
      composite = this.antialiasNode;
    } else if (this.options.antialias === 'fxaa') {
      pipeline.outputColorTransform = false;
      this.antialiasInput = convertToTexture(renderOutput(composite),null,null,{depthBuffer:false});
      this.antialiasNode = fxaa(this.antialiasInput);
      composite = this.antialiasNode;
    }
    pipeline.outputNode = composite;

    this.scenePass = scenePass;
    this.pipeline = pipeline;
  }

  configureClouds(source){
    if(!this.enabled)return false;
    const next=source&&typeof source==='object'?source:null;
    if(Boolean(next)!==Boolean(this.cloudSource)){
      this.dispose();
      this.enabled=supportsWebGpuPostFx(this.renderer);this.cloudSource=next;
      if(this.enabled)this.build();
    }else this.cloudSource=next;
    return Boolean(this.clouds);
  }

  render() {
    if (!this.enabled || !this.pipeline) return false;
    this.clouds?.update(this.cloudSource);
    this.pipeline.render();
    return true;
  }

  diagnostics() {
    return Object.freeze({
      enabled: this.enabled,
      backend: this.enabled ? 'webgpu' : 'unsupported',
      effects: [
        this.options.ao.enabled ? 'gtao' : null,
        this.options.bloom.enabled ? 'bloom' : null,
        this.clouds ? 'volumetric-clouds' : null,
        this.options.antialias !== 'none' ? this.options.antialias : null
      ].filter(Boolean),
      ...(this.clouds?{volumetricClouds:{steps:CLOUD_STEPS,method:'depth-clipped-raymarch',cloudShadows:false}}:{})
    });
  }

  dispose() {
    this.clouds=null;this.cloudSource=null;
    this.antialiasNode?.dispose?.();
    this.antialiasNode = null;
    if (this.antialiasInput?.isRTTNode) this.antialiasInput.dispose();
    this.antialiasInput = null;
    this.scenePass?.dispose?.();
    this.scenePass = null;
    this.aoNode?.dispose?.();
    this.aoNode = null;
    this.bloomNode?.dispose?.();
    this.bloomNode = null;
    this.pipeline?.dispose?.();
    this.pipeline = null;
    this.enabled = false;
  }
}
