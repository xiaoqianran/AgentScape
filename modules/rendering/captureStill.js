import * as THREE from 'three';

import { CanvasTarget } from 'three/webgpu';
import { WebGpuPostFxPipeline } from './WebGpuPostFxPipeline.js';

export function stillDimensions(camera,longEdge){
  if(![1920,3840].includes(longEdge)||!camera?.isPerspectiveCamera)throw new Error('STILL_OPTIONS_INVALID');
  const aspect=camera.aspect;
  if(!Number.isFinite(aspect)||aspect<=0||aspect>10)throw new Error('STILL_CAMERA_ASPECT_INVALID');
  const width=Math.max(1,Math.round(aspect>=1?longEdge:longEdge*aspect));
  const height=Math.max(1,Math.round(aspect>=1?longEdge/aspect:longEdge));
  if(width*height>16_000_000)throw new Error('STILL_PIXEL_LIMIT');
  return {width,height};
}

function stillCamera(camera,width,height){
  camera.updateWorldMatrix(true,false);
  const shot=camera.clone(false);
  camera.matrixWorld.decompose(shot.position,shot.quaternion,shot.scale);
  shot.aspect=width/height;shot.updateProjectionMatrix();shot.updateMatrixWorld(true);
  return shot;
}

const pngBlob=canvas=>new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('STILL_ENCODE_FAILED')),'image/png'));

/**
 * Same WebGPU device, temporary postprocessing graph and unattached sizing
 * target. Only synchronous GPU submission changes renderer/scene state.
 * The async readback and PNG encoding never hold the live viewport hostage.
 */
export async function captureWebGpuStill({renderer,postFx,scene,camera,decoration,excludedRoot,longEdge=1920,validate=()=>{}}){
  const {width,height}=stillDimensions(camera,longEdge);
  if(renderer?.backend?.isWebGPUBackend!==true||!postFx?.enabled)throw new Error('STILL_WEBGPU_POSTFX_UNAVAILABLE');
  if(renderer.xr?.isPresenting||renderer.getOutputRenderTarget?.())throw new Error('STILL_XR_UNSUPPORTED');
  const limit=renderer.backend.device.limits.maxTextureDimension2D;
  if(width>limit||height>limit)throw new Error('STILL_GPU_LIMIT');
  const shot=stillCamera(camera,width,height),canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const sizing=new CanvasTarget(canvas),target=new THREE.RenderTarget(width,height,{depthBuffer:false});
  const previous={canvas:renderer.getCanvasTarget(),target:renderer.getRenderTarget(),
    toneMapping:renderer.toneMapping,outputColorSpace:renderer.outputColorSpace,autoClear:renderer.autoClear,xr:renderer.xr.enabled,
    mrt:renderer.getMRT(),contextNode:renderer.contextNode,opaque:renderer.opaque,transparent:renderer.transparent,lighting:renderer.lighting,
    overrideMaterial:scene.overrideMaterial,trackTimestamp:renderer.backend.trackTimestamp,
    decoration:decoration?.visible,excluded:excludedRoot?.visible};
  let fx,readback,swapped=false;
  try{
    validate();
    try{
      renderer.setCanvasTarget(sizing);swapped=true;
      renderer.setRenderTarget(target);
      // Keep capture queries out of the live frame timing window.
      renderer.backend.trackTimestamp=false;
      if(decoration)decoration.visible=false;
      if(excludedRoot)excludedRoot.visible=false;
      // Automatic viewport optimization does not lower an authored still.
      // Explicit fixed AO settings remain an intentional caller choice.
      let options=postFx.options?.ao?.resolutionScale==='auto'
        ?{...postFx.options,ao:{...postFx.options.ao,resolutionScale:1}}:postFx.options;
      // A standalone still has no valid motion history; spatial AA is deterministic.
      if(options?.antialias==='taa')options={...options,antialias:'smaa'};
      fx=new WebGpuPostFxPipeline({renderer,scene,camera:shot,options});
      fx.configureAtmosphere(excludedRoot?{}:{clouds:postFx.cloudSource,lightShafts:postFx.raySource});
      fx.render();
      if(fx.diagnostics().lightShafts?.status==='waiting-for-shadow'){
        fx.render();
        if(fx.diagnostics().lightShafts?.status!=='active')throw new Error('STILL_LIGHT_SHAFT_SHADOW_UNAVAILABLE');
      }
      readback=renderer.readRenderTargetPixelsAsync(target,0,0,width,height);
    }finally{
      if(decoration)decoration.visible=previous.decoration;
      if(excludedRoot)excludedRoot.visible=previous.excluded;
      renderer.toneMapping=previous.toneMapping;renderer.outputColorSpace=previous.outputColorSpace;
      renderer.autoClear=previous.autoClear;renderer.xr.enabled=previous.xr;
      renderer.setMRT(previous.mrt);renderer.contextNode=previous.contextNode;renderer.opaque=previous.opaque;
      renderer.transparent=previous.transparent;renderer.lighting=previous.lighting;scene.overrideMaterial=previous.overrideMaterial;
      renderer.backend.trackTimestamp=previous.trackTimestamp;
      renderer.setRenderTarget(previous.target);
      if(swapped)renderer.setCanvasTarget(previous.canvas);
    }
    const pixels=await readback;
    if(!(pixels instanceof Uint8Array)||pixels.length!==width*height*4)throw new Error('STILL_READBACK_INVALID');
    const image=document.createElement('canvas');image.width=width;image.height=height;
    const context=image.getContext('2d');
    if(!context)throw new Error('STILL_ENCODE_CONTEXT_UNAVAILABLE');
    context.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer,pixels.byteOffset,pixels.byteLength),width,height),0,0);
    const blob=await pngBlob(image);
    const diagnostics=fx.diagnostics();
    return {blob,width,height,backend:'webgpu',effects:diagnostics.effects,...(diagnostics.gtao?{gtao:diagnostics.gtao}:{})};
  }finally{
    fx?.dispose();target.dispose();
    if(swapped)sizing.dispose();
  }
}

/** A bounded raster still rendered in an isolated WebGL context for legacy
 * backends. This is not a path tracer. */
export async function captureStill({scene,camera,decoration,excludedRoot,exposure=1,longEdge=1920,reversedDepthBuffer=false}){
  const {width,height}=stillDimensions(camera,longEdge);
  const shadows=[];
  scene.traverse(node=>{
    if([].concat(node.material||[]).some(material=>material?.isNodeMaterial))throw new Error('STILL_NODE_MATERIAL_UNSUPPORTED');
    if(node.isLight&&node.shadow)shadows.push([node,node.shadow]);
  });
  // Limit shadow atlas allocations, particularly point lights with six faces.
  const shadowWeight=shadows.reduce((sum,[light])=>sum+(light.castShadow?(light.isPointLight?8:1):0),0);
  const shadowSize=shadowWeight>8?512:shadowWeight>2?1024:2048;
  const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true,...(reversedDepthBuffer?{reversedDepthBuffer:true}:{})});
  const shot=stillCamera(camera,width,height);
  const visible=decoration?.visible;
  const excludedVisible=excludedRoot?.visible;
  let restoreNeeded=false;
  const restore=()=>{
    if(!restoreNeeded)return;
    restoreNeeded=false;
    if(decoration)decoration.visible=visible;
    if(excludedRoot)excludedRoot.visible=excludedVisible;
    for(const [light,shadow] of shadows){if(light.shadow!==shadow)light.shadow.dispose();light.shadow=shadow;}
  };
  try{
    if(reversedDepthBuffer && renderer.capabilities.reversedDepthBuffer!==true)throw new Error('STILL_REVERSED_DEPTH_UNAVAILABLE');
    renderer.setPixelRatio(1);renderer.setSize(width,height,false);
    renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=exposure;
    renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    if(width>renderer.capabilities.maxTextureSize||height>renderer.capabilities.maxTextureSize)throw new Error('STILL_GPU_LIMIT');
    restoreNeeded=true;
    if(decoration)decoration.visible=false;
    if(excludedRoot)excludedRoot.visible=false;
    for(const [light,shadow] of shadows){
      light.shadow=shadow.clone();
      if(light.castShadow){const size=light.isPointLight?Math.min(512,shadowSize):shadowSize;light.shadow.mapSize.set(size,size);}
    }
    try{renderer.render(scene,shot);}
    finally{restore();}
    const blob=await pngBlob(renderer.domElement);
    return {blob,width,height,backend:'webgl2',effects:[]};
  }finally{
    restore();
    renderer.dispose();renderer.forceContextLoss();
  }
}
