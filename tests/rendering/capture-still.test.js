import * as THREE from 'three';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {captureWebGpuStill,stillDimensions} from '../../modules/rendering/captureStill.js';
import {WebGpuPostFxPipeline} from '../../modules/rendering/WebGpuPostFxPipeline.js';

function harness(){
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,16/9,.05,500),decoration=new THREE.Group(),excludedRoot=new THREE.Group();
 scene.add(decoration,excludedRoot);
 const canvas={id:'live'},target={id:'live-target'},mrt={id:'live-mrt'},contextNode={id:'live-context'};
 let currentCanvas=canvas,currentTarget=target,currentMrt=mrt;
 const renderer={backend:{isWebGPUBackend:true,device:{limits:{maxTextureDimension2D:8192}},trackTimestamp:true},
  xr:{enabled:true},toneMapping:THREE.ACESFilmicToneMapping,outputColorSpace:THREE.SRGBColorSpace,autoClear:true,
  opaque:true,transparent:true,lighting:true,contextNode,
  getCanvasTarget:()=>currentCanvas,setCanvasTarget:vi.fn(value=>currentCanvas=value),
  getRenderTarget:()=>currentTarget,setRenderTarget:vi.fn(value=>currentTarget=value),
  getMRT:()=>currentMrt,setMRT:vi.fn(value=>currentMrt=value),getOutputRenderTarget:()=>null,
  readRenderTargetPixelsAsync:vi.fn(),coordinateSystem:THREE.WebGPUCoordinateSystem,shadowMap:{enabled:true}};
 const postFx={enabled:true,options:{ao:false,bloom:false,antialias:'none'}};
 return {renderer,scene,camera,decoration,excludedRoot,postFx,canvas,target,mrt,contextNode};
}
describe('native WebGPU still capture',()=>{
 beforeEach(()=>{
  vi.stubGlobal('document',{createElement:()=>({width:1,height:1,getContext:()=>({putImageData:vi.fn()}),toBlob:cb=>cb(new Blob(['png'],{type:'image/png'}))})});
  vi.stubGlobal('ImageData',class{constructor(data,width,height){Object.assign(this,{data,width,height});}});
 });
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
 it('keeps the source framing and rejects unsupported dimensions',()=>{
  const camera=new THREE.PerspectiveCamera(35,9/16);
  expect(stillDimensions(camera,3840)).toEqual({width:2160,height:3840});
  expect(()=>stillDimensions(camera,4096)).toThrow('STILL_OPTIONS_INVALID');
  camera.aspect=0;expect(()=>stillDimensions(camera,1920)).toThrow('STILL_CAMERA_ASPECT_INVALID');
 });
 it('restores the live renderer and visibility before async readback completes',async()=>{
  const h=harness();let resolve;const pending=new Promise(r=>resolve=r);
  h.renderer.readRenderTargetPixelsAsync.mockReturnValue(pending);
  const render=vi.spyOn(WebGpuPostFxPipeline.prototype,'render').mockImplementation(function(){
   expect(h.renderer.getCanvasTarget()).not.toBe(h.canvas);expect(h.renderer.getRenderTarget()).not.toBe(h.target);
   expect(h.renderer.backend.trackTimestamp).toBe(false);expect(h.decoration.visible).toBe(false);expect(h.excludedRoot.visible).toBe(false);
   return true;
  });
  const request=captureWebGpuStill(h);
  expect(render).toHaveBeenCalledOnce();
  expect(h.renderer.getCanvasTarget()).toBe(h.canvas);expect(h.renderer.getRenderTarget()).toBe(h.target);
  expect(h.renderer.backend.trackTimestamp).toBe(true);expect(h.decoration.visible).toBe(true);expect(h.excludedRoot.visible).toBe(true);
  resolve(new Uint8Array(1920*1080*4));expect(await request).toMatchObject({width:1920,height:1080,backend:'webgpu',effects:[]});
 });
 it('restores render state and disposes temporary passes when a render fails',async()=>{
  const h=harness(),material=new THREE.MeshBasicMaterial();
  const dispose=vi.spyOn(WebGpuPostFxPipeline.prototype,'dispose');
  vi.spyOn(WebGpuPostFxPipeline.prototype,'render').mockImplementation(()=>{
   h.renderer.toneMapping=0;h.renderer.outputColorSpace='';h.renderer.xr.enabled=false;h.renderer.autoClear=false;
   h.renderer.setMRT(null);h.renderer.contextNode=null;h.renderer.opaque=false;h.renderer.transparent=false;h.renderer.lighting=false;
   h.scene.overrideMaterial=material;throw Error('shader failure');
  });
  try{
   await expect(captureWebGpuStill(h)).rejects.toThrow('shader failure');
   expect(h.renderer.getCanvasTarget()).toBe(h.canvas);expect(h.renderer.getRenderTarget()).toBe(h.target);
   expect(h.renderer.getMRT()).toBe(h.mrt);expect(h.renderer.contextNode).toBe(h.contextNode);
   expect(h.renderer).toMatchObject({toneMapping:THREE.ACESFilmicToneMapping,outputColorSpace:THREE.SRGBColorSpace,autoClear:true,opaque:true,transparent:true,lighting:true,xr:{enabled:true},backend:{trackTimestamp:true}});
   expect(h.scene.overrideMaterial).toBeNull();expect(h.decoration.visible).toBe(true);expect(h.excludedRoot.visible).toBe(true);
   expect(dispose).toHaveBeenCalledOnce();expect(h.renderer.readRenderTargetPixelsAsync).not.toHaveBeenCalled();
  }finally{material.dispose();}
 });
 it('fails explicitly on invalid GPU readback without leaving a capture active',async()=>{
  const h=harness();vi.spyOn(WebGpuPostFxPipeline.prototype,'render').mockReturnValue(true);
  h.renderer.readRenderTargetPixelsAsync.mockResolvedValue(new Uint8Array(4));
  await expect(captureWebGpuStill(h)).rejects.toThrow('STILL_READBACK_INVALID');
  expect(h.renderer.getCanvasTarget()).toBe(h.canvas);expect(h.renderer.backend.trackTimestamp).toBe(true);
 });
});

it('keeps automatic viewport optimization out of the full-resolution still and preserves the live options',async()=>{
  vi.stubGlobal('document',{createElement:()=>({width:1,height:1,getContext:()=>({putImageData:vi.fn()}),toBlob:cb=>cb(new Blob(['png'],{type:'image/png'}))})});
  vi.stubGlobal('ImageData',class{});
  const h=harness();h.postFx.options.ao={resolutionScale:'auto',samples:24};
  h.renderer.readRenderTargetPixelsAsync.mockResolvedValue(new Uint8Array(1920*1080*4));
  const render=vi.spyOn(WebGpuPostFxPipeline.prototype,'render').mockImplementation(function(){
    expect(this.options.ao.resolutionScale).toBe(1);expect(this.aoNode.resolutionScale).toBe(1);return true;
  });
  try{
    const result=await captureWebGpuStill(h);expect(result.gtao).toMatchObject({resolutionScale:1,policy:'fixed',reconstruction:'native',samples:24});
    expect(h.postFx.options.ao.resolutionScale).toBe('auto');expect(render).toHaveBeenCalledOnce();
  }finally{vi.restoreAllMocks();vi.unstubAllGlobals();}
});
