import * as THREE from 'three';
import {normalizeVolumetricClouds,CLOUD_STEPS} from '../../modules/rendering/VolumetricClouds.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WebGpuPostFxPipeline,
  normalizeWebGpuPostFxOptions,
  resolveGtaoResolution,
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
      effects:['gtao','bloom','smaa'],
      gtao:{resolutionScale:1,policy:'auto',samples:24,reconstruction:'native'}
    });
    expect(pipeline.scenePass).toBeTruthy();
    expect(pipeline.scenePass.options.samples).toBe(0);
    expect(pipeline.aoNode.resolutionScale).toBe(1);
    expect(pipeline.aoNode.samples.value).toBe(24);
    pipeline.dispose();
  });


  it('defers graph construction until first presentation and reuses the graph',()=>{
    const renderer={backend:{isWebGPUBackend:true},shadowMap:{enabled:true}};
    const scene=new THREE.Scene(),light=new THREE.DirectionalLight();
    scene.add(light);light.castShadow=true;
    const fx=new WebGpuPostFxPipeline({renderer,scene,camera:new THREE.PerspectiveCamera(),deferBuild:true,options:{ao:false,bloom:false,antialias:'none'}});
    try{
      expect(fx.pipeline).toBeNull();
      fx.configureAtmosphere({lightShafts:{light}});
      expect(fx.pipeline).toBeNull();
      expect(fx.ensureGraph()).toBe(true);
      const graph=fx.pipeline;
      expect(graph).toBeTruthy();
      expect(fx.ensureGraph()).toBe(true);
      expect(fx.pipeline).toBe(graph);
      graph.render=vi.fn();
      fx.render();fx.render();
      expect(graph.render).toHaveBeenCalledTimes(2);
      expect(fx.pipeline).toBe(graph);
    }finally{fx.dispose();}
    expect(fx.ensureGraph()).toBe(false);
  });

  it('supports optional temporal AA with velocity MRT and explicit history reset',()=>{
    const renderer={backend:{isWebGPUBackend:true},toneMapping:THREE.ACESFilmicToneMapping,outputColorSpace:THREE.SRGBColorSpace};
    const camera=new THREE.PerspectiveCamera(),pipeline=new WebGpuPostFxPipeline({renderer,scene:new THREE.Scene(),camera,options:{antialias:'taa',ao:false,bloom:false}});
    try{
      expect(normalizeWebGpuPostFxOptions({}).antialias).toBe('smaa');
      expect(pipeline.antialiasNode.isTRAANode).toBe(true);
      expect(pipeline.diagnostics()).toMatchObject({effects:['taa'],temporal:{frames:0,resets:0}});
      pipeline.updateTemporalView(camera);pipeline.temporalFrames=4;
      camera.position.x=20;pipeline.prepareCamera(camera);pipeline.updateTemporalView(camera);
      expect(pipeline.diagnostics().temporal).toMatchObject({frames:0,resets:1});
      expect(pipeline.resetTemporalHistory()).toBe(true);
    }finally{pipeline.dispose();}
  });

  it('enables native SSGI only when temporal and GPU feature requirements are met',()=>{
    const renderer={backend:{isWebGPUBackend:true},hasFeature:()=>true};
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
    const fx=new WebGpuPostFxPipeline({renderer,scene,camera,options:{gi:{intensity:3,stepCount:999},bloom:false}});
    try{
      expect(fx.diagnostics()).toMatchObject({effects:['ssgi','taa'],ssgi:{status:'active',steps:32}});
      expect(fx.aoNode).toBeNull();expect(fx.giNode.giIntensity.value).toBe(3);
      expect(fx.scenePass.getMRT()).toBeTruthy();
    }finally{fx.dispose();}
    const fallback=new WebGpuPostFxPipeline({renderer:{...renderer,hasFeature:()=>false},scene,camera,options:{gi:true}});
    try{expect(fallback.diagnostics()).toMatchObject({effects:['gtao','bloom','taa'],ssgi:{status:'feature-unavailable'}});}finally{fallback.dispose();}
    const spatial=new WebGpuPostFxPipeline({renderer,scene,camera,options:{gi:true,antialias:'smaa'}});
    try{expect(spatial.diagnostics().ssgi.status).toBe('requires-taa');}finally{spatial.dispose();}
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
    expect(options.ao).toMatchObject({ enabled:true, resolutionScale:'auto', radius:0.45, samples:24 });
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

it('normalizes cloud bounds, builds one optional depth-clipped effect, and releases the previous pipeline',()=>{
  const value=normalizeVolumetricClouds({baseHeight:8,topHeight:0,density:Infinity,coverage:2,sunDirection:[0,0,0],maxDistance:Infinity});
  expect(value).toMatchObject({baseHeight:8,topHeight:8.5,density:.055,coverage:1,sunDirection:[0,1,0],maxDistance:150});
  const pipeline=new WebGpuPostFxPipeline({renderer:{backend:{isWebGPUBackend:true}},scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),options:{ao:false,bloom:false,antialias:'none'}});
  const old=pipeline.scenePass,dispose=vi.spyOn(old,'dispose');
  expect(pipeline.configureClouds({density:.1})).toBe(true);
  expect(dispose).toHaveBeenCalledOnce();
  expect(pipeline.diagnostics()).toMatchObject({effects:['volumetric-clouds'],volumetricClouds:{steps:CLOUD_STEPS,cloudShadows:false}});
  const pass=pipeline.scenePass;
  pipeline.configureClouds({density:.2});
  expect(pipeline.scenePass).toBe(pass);
  pipeline.configureClouds(null);
  expect(pipeline.diagnostics().effects).toEqual([]);
  pipeline.dispose();
});

it('keeps camera matrix identity across navigation/creative view switching and respects parented camera poses',()=>{
 const scene=new THREE.Scene(),navigation=new THREE.PerspectiveCamera(45,2,.05,120);
 const renderer={backend:{isWebGPUBackend:true},coordinateSystem:THREE.WebGPUCoordinateSystem};
 const fx=new WebGpuPostFxPipeline({renderer,scene,camera:navigation,options:{ao:false,bloom:false,antialias:'none'}});
 try{
  const graph=fx.pipeline,pass=fx.scenePass,camera=fx.camera,inverse=camera.projectionMatrixInverse;
  const parent=new THREE.Group();parent.position.set(3,2,-5);
  const creative=new THREE.PerspectiveCamera(28,16/9,.2,400);creative.position.set(1,2,3);creative.layers.set(2);parent.add(creative);
  fx.prepareCamera(creative);
  expect(fx.camera).toBe(camera);expect(camera.projectionMatrixInverse).toBe(inverse);expect(pass.camera).toBe(camera);
  expect(camera.position.toArray()).toEqual([4,4,-2]);expect(camera).toMatchObject({fov:28,near:.2,far:400,aspect:16/9});
  expect(camera.layers.mask).toBe(creative.layers.mask);expect(camera.coordinateSystem).toBe(THREE.WebGPUCoordinateSystem);
  expect(creative.coordinateSystem).toBe(THREE.WebGLCoordinateSystem);
  fx.prepareCamera(navigation);expect(camera.position.toArray()).toEqual([0,0,0]);expect(camera.fov).toBe(45);
  expect(fx.pipeline).toBe(graph);expect(fx.scenePass).toBe(pass);
 }finally{fx.dispose();}
});

it('waits for a native shadow texture, rebuilds only on source identity changes, and disposes the light-shaft pass',()=>{
 const renderer={backend:{isWebGPUBackend:true},shadowMap:{enabled:true}};
 const scene=new THREE.Scene(),light=new THREE.DirectionalLight();scene.add(light);light.castShadow=true;
 const fx=new WebGpuPostFxPipeline({renderer,scene,camera:new THREE.PerspectiveCamera(),options:{ao:false,bloom:false,antialias:'none'}});
 const source={light,density:.9};
 try{
  fx.configureAtmosphere({lightShafts:source});
  expect(fx.diagnostics().lightShafts.status).toBe('waiting-for-shadow');
  const waiting=fx.pipeline;fx.syncAtmosphere();expect(fx.pipeline).toBe(waiting);
  light.shadow.map=new THREE.RenderTarget(16,16,{depthTexture:new THREE.DepthTexture(16,16)});
  fx.syncAtmosphere();
  expect(fx.diagnostics()).toMatchObject({effects:['shadowed-light-shafts'],lightShafts:{status:'active',steps:32,resolutionScale:.5}});
  const graph=fx.pipeline,node=fx.rayNode,disposed=vi.spyOn(node,'dispose');
  source.density=.3;fx.syncAtmosphere();expect(fx.pipeline).toBe(graph);
  fx.configureAtmosphere({});expect(disposed).toHaveBeenCalledOnce();expect(fx.diagnostics().effects).toEqual([]);
 }finally{fx.dispose();light.shadow.dispose();}
});

it('selects the UHD automatic GTAO scale from physical pixels without rebuilding the postprocessing graph',()=>{
  expect(resolveGtaoResolution('auto',1920,1080)).toBe(1);
  expect(resolveGtaoResolution('auto',2560,1440)).toBe(1);
  expect(resolveGtaoResolution('auto',3840,2160)).toBe(.5);
  expect(resolveGtaoResolution('auto',2160,3840)).toBe(.5);
  expect(resolveGtaoResolution('auto',NaN,2160)).toBe(1);
  expect(resolveGtaoResolution(1,3840,2160)).toBe(1);
  expect(resolveGtaoResolution(.75,1920,1080)).toBe(.75);
  let size=[1920,1080];
  const renderer={backend:{isWebGPUBackend:true},getDrawingBufferSize:target=>target.set(...size)};
  const fx=new WebGpuPostFxPipeline({renderer,scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),options:{bloom:false,antialias:'none'}});
  try{
    const graph=fx.pipeline,node=fx.aoNode,visibility=fx.aoVisibility;
    graph.render=vi.fn();
    fx.render();expect(fx.diagnostics().gtao).toMatchObject({resolutionScale:1,policy:'auto',reconstruction:'native',samples:24});
    size=[3840,2160];fx.render();expect(fx.diagnostics().gtao).toMatchObject({resolutionScale:.5,policy:'auto',reconstruction:'bilateral',samples:24});
    size=[1920,1080];fx.render();expect(fx.diagnostics().gtao.resolutionScale).toBe(1);
    expect(fx.pipeline).toBe(graph);expect(fx.aoNode).toBe(node);expect(fx.aoVisibility).toBe(visibility);
    expect(graph.render).toHaveBeenCalledTimes(3);
  }finally{fx.dispose();}
});

it('preserves explicit native or fractional GTAO choices and normalizes unsupported reconstruction names',()=>{
  const renderer={backend:{isWebGPUBackend:true},getDrawingBufferSize:target=>target.set(3840,2160)};
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  for(const [resolutionScale,reconstruction] of [[1,'native'],[.75,'bilateral'],[.5,'linear']]){
    const fx=new WebGpuPostFxPipeline({renderer,scene,camera,options:{ao:{resolutionScale,reconstruction},bloom:false,antialias:'none'}});
    try{fx.pipeline.render=vi.fn();fx.render();expect(fx.diagnostics().gtao).toMatchObject({resolutionScale,policy:'fixed',reconstruction});}
    finally{fx.dispose();}
  }
  expect(normalizeWebGpuPostFxOptions({ao:{resolutionScale:0,reconstruction:'invalid'}}).ao).toMatchObject({resolutionScale:.25,reconstruction:'bilateral'});
});
