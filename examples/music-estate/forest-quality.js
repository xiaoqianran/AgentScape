import * as THREE from 'three';
import {createRenderer,disposeOwnedRenderer} from '../../modules/rendering/createRenderer.js';
import {openEstate} from './world.js';

// Frozen before the PC2 run. Holdout camera positions and headings differ
// from the calibration and the published route. Do not retune on holdout.
const calibration=[
  [[0,7,157],[0,1,116]], [[-6,6,86],[0,1,50]], [[8,4,34],[0,1.5,4]]
];
const holdout=[
  [[-17,9,145],[-7,1,83]], [[21,10,131],[-2,2,74]], [[-10,5,112],[15,0,66]],
  [[19,8,93],[5,2,57]], [[-15,6,65],[-3,2,29]], [[9,5,49],[-5,1,13]]
];
const motion=Array.from({length:30},(_,i)=>{
  const t=i/29;return [[-5+10*t,6,116-72*t],[0,1,73-64*t]];
});
const width=640,height=360, roi=[64,108,576,324];
const thresholds={holdoutRatio:.90,greenRatio:.90,maxPoseWorsening:.75,absolutePopWorsening:.30};
const r=n=>Number(n.toFixed(4));
function cameraAt(camera,[eye,aim]){camera.position.fromArray(eye);camera.lookAt(...aim);camera.updateMatrixWorld();}
function glAdapter(renderer,backend){
  if(backend==='webgpu'){
    const a=renderer.backend.device.adapterInfo;
    return a?{vendor:a.vendor,architecture:a.architecture,description:a.description,fallback:a.isFallbackAdapter??null}:null;
  }
  const gl=renderer.backend.gl,extension=gl.getExtension('WEBGL_debug_renderer_info');
  return extension?{vendor:gl.getParameter(extension.UNMASKED_VENDOR_WEBGL),description:gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)}:null;
}
async function record(backend,mode){
  const canvas=document.createElement('canvas'), copy=document.createElement('canvas');
  const [left,top,right,bottom]=roi;
  copy.width=right-left;copy.height=bottom-top;
  const ctx=copy.getContext('2d',{willReadFrequently:true});
  const {renderer}=await createRenderer({mode:backend,canvas,antialias:false});
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(49,width/height,.1,190);
  let estate;
  try{
    renderer.setPixelRatio(1);renderer.setSize(width,height,false);
    estate=await openEstate(scene,mode);
    const identity=glAdapter(renderer,backend);
    const take=(pose,settle)=>{
      cameraAt(camera,pose);
      let state;
      for(let i=0;i<(settle?8:1);i++)state=estate.update(camera.position);
      if(!estate.near(camera.position).attached||state.errors||state.disposeErrors)throw Error('ESTATE_HLOD_CAPTURE_UNREADY');
      if(state.far&&state.far.activeFarCells+state.resident!==estate.authored.chunks)throw Error('ESTATE_HLOD_COVERAGE_LOSS');
      renderer.render(scene,camera);
      const counters=renderer.info.render;
      ctx.drawImage(canvas,left,top,copy.width,copy.height,0,0,copy.width,copy.height);
      return {pixels:ctx.getImageData(0,0,copy.width,copy.height).data,near:state.resident,
        far:state.far?.activeFarCells??0,changes:state.far?.changedParents??0,drawCalls:counters.drawCalls??counters.calls,triangles:counters.triangles};
    };
    // Use separate static poses plus one continuously advancing sequence.
    const samples={calibration:calibration.map(p=>take(p,true)),holdout:holdout.map(p=>take(p,true)),motion:[]};
    take(motion[0],true);
    for(const pose of motion)samples.motion.push(take(pose,false));
    // The readback should not silently accept a cleared canvas.
    if(samples.calibration.some(s=>s.pixels.every(v=>v===0)||s.pixels.every((v,i)=>i%4===3||v===0)))
      throw Error('ESTATE_HLOD_BLANK_CAPTURE');
    const released=estate.close();estate=null;
    if(released.resident||released.far?.activeFarCells||scene.children.length)throw Error('ESTATE_HLOD_DISPOSAL');
    return {samples,identity};
  }finally{estate?.close();await disposeOwnedRenderer(renderer);}
}
function error(ref,candidate,priorRef,priorCandidate){
  let sum=0,greenSum=0,greenPixels=0,delta=0;
  const pixels=ref.length/4;
  for(let i=0;i<ref.length;i+=4){
    const green=ref[i+1]>ref[i]*1.04&&ref[i+1]>ref[i+2]*1.07;
    if(green)greenPixels++;
    for(let c=0;c<3;c++){
      const residual=candidate[i+c]-ref[i+c],a=Math.abs(residual);
      sum+=a;if(green)greenSum+=a;
      if(priorRef)delta+=Math.abs(residual-(priorCandidate[i+c]-priorRef[i+c]));
    }
  }
  return {mae:r(sum/(pixels*3)),greenMae:greenPixels?r(greenSum/(greenPixels*3)):null,
    referenceGreenPixels:greenPixels,residualJump:priorRef?r(delta/(pixels*3)):null};
}
function compare(reference,candidate,sequence){
  return candidate.map((x,i)=>{
    const {pixels,...counts}=x;
    const t=sequence&&i>0;
    const {drawCalls,triangles}=reference[i];
    return {...error(reference[i].pixels,pixels,t?reference[i-1].pixels:null,t?candidate[i-1].pixels:null),
      ...counts,referenceDrawCalls:drawCalls,referenceTriangles:triangles};
  });
}
const mean=(a,key)=>a.reduce((sum,row)=>sum+row[key],0)/a.length;
const max=(a,key)=>Math.max(...a.map(row=>row[key]));
export async function runForestQuality(backend){
  const all=await record(backend,'all'), stream=await record(backend,'stream'), hlod=await record(backend,'hlod');
  const controls={},proxy={};
  for(const key of ['calibration','holdout','motion']){
    controls[key]=compare(all.samples[key],stream.samples[key],key==='motion');
    proxy[key]=compare(all.samples[key],hlod.samples[key],key==='motion');
  }
  const sufficientGreen=proxy.holdout.every(s=>s.referenceGreenPixels>=500);
  const summary={
    streamHoldoutMean:r(mean(controls.holdout,'mae')),hlodHoldoutMean:r(mean(proxy.holdout,'mae')),
    streamGreenMean:sufficientGreen?r(mean(controls.holdout,'greenMae')):null,
    hlodGreenMean:sufficientGreen?r(mean(proxy.holdout,'greenMae')):null,
    streamPop:r(max(controls.motion,'residualJump')),hlodPop:r(max(proxy.motion,'residualJump')),
    worstPoseWorsening:r(max(proxy.holdout.map((s,i)=>({delta:s.mae-controls.holdout[i].mae})),'delta'))
  };
  const gates={
    visibleCoverage:true,
    holdout:summary.hlodHoldoutMean<=summary.streamHoldoutMean*thresholds.holdoutRatio,
    green:sufficientGreen&&summary.hlodGreenMean<=summary.streamGreenMean*thresholds.greenRatio,
    worstPose:summary.worstPoseWorsening<=thresholds.maxPoseWorsening,
    temporalPop:summary.hlodPop<=summary.streamPop+thresholds.absolutePopWorsening
  };
  return {schema:'estate-far-forest-quality.v1',backend,adapter:all.identity,three:THREE.REVISION,
    browser:navigator.userAgent,resolution:[width,height],roi,inputs:{calibration,holdout,motion},
    thresholds,summary,gates,qualified:Object.values(gates).every(Boolean),controls,proxy};
}
