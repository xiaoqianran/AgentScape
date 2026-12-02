import { RenderPipeline } from 'three/webgpu';
import { Color, Vector2 } from 'three';
import { convertToTexture, mrt, normalView, output, pass, renderOutput, uniform, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { fxaa } from 'three/examples/jsm/tsl/display/FXAANode.js';
import { smaa } from 'three/examples/jsm/tsl/display/SMAANode.js';
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js';
import {createVolumetricClouds,CLOUD_STEPS} from './VolumetricClouds.js';
import {godrays} from 'three/examples/jsm/tsl/display/GodraysNode.js';
import {createGtaoReconstruction} from './GtaoReconstruction.js';

const bounded=(value,fallback,min,max)=>Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
const RAY_STEPS=32;
export const GTAO_AUTO_MIN_PIXELS=8_000_000;

// Preserve full-resolution AO below UHD-class output. At UHD and above,
// half-resolution native integration + edge-aware reconstruction is used.
export function resolveGtaoResolution(requested,width,height){
  if(requested!=='auto')return bounded(requested,1,.25,2);
  return Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0&&width*height>=GTAO_AUTO_MIN_PIXELS?.5:1;
}

const DEFAULT_OPTIONS = Object.freeze({
  ao: Object.freeze({
    enabled: true,
    resolutionScale: 'auto',
    reconstruction: 'bilateral',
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
  const ao=effectOptions(DEFAULT_OPTIONS.ao, options.ao);
  ao.resolutionScale=Number.isFinite(ao.resolutionScale)?resolveGtaoResolution(ao.resolutionScale):'auto';
  ao.reconstruction=ao.reconstruction==='linear'?'linear':'bilateral';
  return {
    antialias,
    ao,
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
    // TSL depth, AO and volume uniforms capture camera object/matrix identity.
    // Copy the active view into one renderer-owned camera, never rebuild on
    // view changes and never overwrite the authored/navigation camera.
    this.sourceCamera = camera;
    this.camera = camera.clone(false);
    this.options = normalizeWebGpuPostFxOptions(options);
    this.enabled = supportsWebGpuPostFx(renderer);
    this.pipeline = null;
    this.scenePass = null;
    this.aoNode = null;
    this.aoVisibility = null;
    this.aoSize = new Vector2();
    this.bloomNode = null;
    this.antialiasNode = null;
    this.antialiasInput = null;
    this.cloudSource=null;this.clouds=null;
    this.raySource=null;this.rayLight=null;this.rayDepth=null;this.rayNode=null;this.rayTint=null;
    this.prepareCamera(camera);

    if (this.enabled) this.build();
  }

  prepareCamera(source=this.sourceCamera){
    const camera=this.camera;
    if(source===camera)return camera;
    if(source.type!==camera.type)throw new TypeError('PostFX camera type mismatch');
    source.updateWorldMatrix(true,false);
    source.matrixWorld.decompose(camera.position,camera.quaternion,camera.scale);
    camera.matrixAutoUpdate=true;camera.matrixWorldAutoUpdate=true;
    camera.layers.mask=source.layers.mask;
    for(const key of ['near','far','zoom','fov','focus','aspect','filmGauge','filmOffset','left','right','top','bottom']){
      if(key in source)camera[key]=source[key];
    }
    camera.view=source.view?Object.assign(camera.view||{},source.view):null;
    camera.coordinateSystem=this.renderer.coordinateSystem??source.coordinateSystem;
    if(camera.coordinateSystem!==source.coordinateSystem||camera.reversedDepth!==source.reversedDepth)camera.updateProjectionMatrix();
    else{
      camera.projectionMatrix.copy(source.projectionMatrix);
      camera.projectionMatrixInverse.copy(source.projectionMatrixInverse);
    }
    camera.updateMatrixWorld(true);
    return camera;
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
      aoNode.resolutionScale = resolveGtaoResolution(settings.resolutionScale);
      aoNode.radius.value = settings.radius;
      aoNode.thickness.value = settings.thickness;
      aoNode.distanceExponent.value = settings.distanceExponent;
      aoNode.distanceFallOff.value = settings.distanceFallOff;
      aoNode.scale.value = settings.scale;
      aoNode.samples.value = settings.samples;
      const aoTexture=aoNode.getTextureNode();
      const visibility=(settings.resolutionScale==='auto'||settings.resolutionScale<1)&&settings.reconstruction==='bilateral'
        ?createGtaoReconstruction({aoTexture,depthTexture:scenePass.getTextureNode('depth'),normalTexture:scenePass.getTextureNode('normal'),
          camera:this.camera,radius:aoNode.radius,reversedDepth:this.renderer.reversedDepthBuffer===true})
        :aoTexture.r;
      this.aoVisibility=visibility;
      composite = composite.mul(vec4(vec3(visibility), 1));
      this.aoNode = aoNode;
    }

    if (this.options.bloom.enabled) {
      const settings = this.options.bloom;
      this.bloomNode = bloom(sceneColor, settings.strength, settings.radius, settings.threshold);
      composite = composite.add(this.bloomNode);
    }

    if(this.rayLight){
      this.rayNode=godrays(scenePass.getTextureNode('depth'),this.camera,this.rayLight);
      this.rayNode.raymarchSteps.value=RAY_STEPS;
      this.rayNode.resolutionScale=.5;
      this.rayTint=uniform(new Color());
      const amount=this.rayNode.getTextureNode().r.clamp(0,1);
      composite=vec4(composite.rgb.mix(this.rayTint,amount),composite.a);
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
    this.configureAtmosphere({clouds:source,lightShafts:this.raySource});
    return Boolean(this.clouds);
  }

  configureAtmosphere({clouds=null,lightShafts=null}={}){
    if(!this.enabled)return false;
    const next=clouds&&typeof clouds==='object'?clouds:null;
    const changed=Boolean(next)!==Boolean(this.cloudSource);
    this.cloudSource=next;
    this.raySource=lightShafts?.light?.isDirectionalLight===true?lightShafts:null;
    this.syncAtmosphere(changed);
    return true;
  }

  syncAtmosphere(force=false){
    const light=this.raySource?.light;
    // The beauty pass must first produce the real native shadow texture.
    // Until then render the rest of PostFX, rather than compiling against
    // a null depth texture or inventing a light shaft.
    const depth=light?.castShadow&&this.renderer.shadowMap?.enabled?light.shadow?.map?.depthTexture:null;
    const active=depth?light:null;
    if(force||active!==this.rayLight||(depth??null)!==this.rayDepth){
      this.disposeGraph();
      this.rayLight=active;this.rayDepth=depth??null;
      this.build();
    }
  }

  render(camera=this.sourceCamera) {
    if (!this.enabled || !this.pipeline) return false;
    this.prepareCamera(camera);
    this.syncAtmosphere();
    if(this.aoNode&&this.options.ao.resolutionScale==='auto'){
      const size=this.renderer.getDrawingBufferSize?.(this.aoSize);
      this.aoNode.resolutionScale=resolveGtaoResolution('auto',size?.x,size?.y);
    }
    this.clouds?.update(this.cloudSource);
    if(this.rayNode){
      const settings=this.raySource;
      this.rayNode.density.value=bounded(settings.density,.65,0,3)*bounded(this.rayLight.intensity,1,0,4)/3;
      this.rayNode.maxDensity.value=bounded(settings.maxDensity,.35,0,.9);
      this.rayNode.distanceAttenuation.value=bounded(settings.distanceAttenuation,1,0,4);
      this.rayTint.value.setHex(bounded(settings.tint,0xffe1ae,0,0xffffff));
    }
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
        this.rayNode ? 'shadowed-light-shafts' : null,
        this.options.antialias !== 'none' ? this.options.antialias : null
      ].filter(Boolean),
      ...(this.aoNode?{gtao:{resolutionScale:this.aoNode.resolutionScale,policy:this.options.ao.resolutionScale==='auto'?'auto':'fixed',
        samples:this.aoNode.samples.value,reconstruction:this.aoNode.resolutionScale<1?this.options.ao.reconstruction:'native'}}:{}),
      ...(this.raySource?{lightShafts:{status:this.rayNode?'active':'waiting-for-shadow',steps:RAY_STEPS,resolutionScale:.5,method:'shadow-map-raymarch'}}:{}),
      ...(this.clouds?{volumetricClouds:{steps:CLOUD_STEPS,method:'depth-clipped-raymarch',cloudShadows:false}}:{})
    });
  }

  disposeGraph() {
    this.clouds=null;
    this.rayNode?.dispose();this.rayNode=null;this.rayTint=null;
    this.antialiasNode?.dispose?.();
    this.antialiasNode = null;
    if (this.antialiasInput?.isRTTNode) this.antialiasInput.dispose();
    this.antialiasInput = null;
    this.scenePass?.dispose?.();
    this.scenePass = null;
    this.aoNode?.dispose?.();
    this.aoNode = null;
    this.aoVisibility = null;
    this.bloomNode?.dispose?.();
    this.bloomNode = null;
    this.pipeline?.dispose?.();
    this.pipeline = null;
  }

  dispose(){
    this.disposeGraph();
    this.cloudSource=null;this.raySource=null;this.rayLight=null;this.rayDepth=null;
    this.enabled=false;
  }
}
