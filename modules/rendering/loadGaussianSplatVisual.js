import { disposeObject3D } from './disposeObject3D.js';
import { decodeGaussianSpz, gaussianAdmission, DEFAULT_RUNTIME_SPLAT_BUDGET } from './GaussianSpzData.js';

export { DEFAULT_RUNTIME_SPLAT_BUDGET } from './GaussianSpzData.js';

const sampleTypedArray=(input,stride,sourceCount,targetCount)=>{
  if(!input || targetCount>=sourceCount)return input;
  const output=new input.constructor(targetCount*stride);
  for(let index=0;index<targetCount;index+=1){
    const sourceIndex=Math.min(sourceCount-1,Math.floor(index*sourceCount/targetCount));
    output.set(input.subarray(sourceIndex*stride,sourceIndex*stride+stride),index*stride);
  }
  return output;
};

export function budgetGaussianData(data,maxSplats=DEFAULT_RUNTIME_SPLAT_BUDGET){
  const sourceSplatCount=Math.floor((data?.position?.length||0)/4);
  if(!sourceSplatCount)return {data,sourceSplatCount:0,splatCount:0,sampled:false};
  const {splatCount}=gaussianAdmission(sourceSplatCount,maxSplats);
  if(splatCount===sourceSplatCount)return {data,sourceSplatCount,splatCount,sampled:false};
  const extra=data.extra||{};
  return {
    data:{
      ...data,
      position:sampleTypedArray(data.position,4,sourceSplatCount,splatCount),
      color:sampleTypedArray(data.color,4,sourceSplatCount,splatCount),
      covariance:sampleTypedArray(data.covariance,8,sourceSplatCount,splatCount),
      extra:{
        ...extra,
        ...(extra.sh1?{sh1:sampleTypedArray(extra.sh1,2,sourceSplatCount,splatCount)}:{}),
        ...(extra.sh2?{sh2:sampleTypedArray(extra.sh2,4,sourceSplatCount,splatCount)}:{}),
        ...(extra.sh3?{sh3:sampleTypedArray(extra.sh3,4,sourceSplatCount,splatCount)}:{})
      }
    },
    sourceSplatCount,
    splatCount,
    sampled:true
  };
}

export async function loadGaussianSplatVisual({source,maxSplats=DEFAULT_RUNTIME_SPLAT_BUDGET,renderer,signal}={}) {
  if(!source) throw new TypeError('Gaussian splat visual source is required');
  if(renderer && renderer.backend?.isWebGPUBackend!==true) throw Object.assign(new Error('GAUSSIAN_WEBGPU_REQUIRED'),{code:'GAUSSIAN_WEBGPU_REQUIRED'});
  const format=String(source.format||source.url?.split(/[?#]/,1)[0]?.split('.').at(-1)||'').toLowerCase();
  if(format!=='spz') throw new TypeError(`Unsupported generated visual format: ${format||'unknown'}`);
  signal?.throwIfAborted();
  let bytes=source.data instanceof Uint8Array
    ? source.data
    : source.data instanceof ArrayBuffer
      ? new Uint8Array(source.data)
      : null;
  if(!bytes){
    if(typeof source.url!=='string'||!source.url) throw new TypeError('Gaussian splat visual requires url or data');
    const response=await fetch(source.url,{signal});
    if(!response.ok) throw new Error(`Failed to load generated SPZ visual: ${response.status}`);
    bytes=new Uint8Array(await response.arrayBuffer());
  }

  const {GSMesh}=await import('three-gsmesh');
  const decoded=await decodeGaussianSpz(bytes,{maxSplats,limits:renderer?.backend?.device?.limits,signal});
  signal?.throwIfAborted();
  // Update depth order whenever the camera changes; the dependency already
  // skips an unchanged view and coalesces pending compute submissions.
  const object=new GSMesh(decoded.data,{sortIntervalFrames:1});
  object.name='GaussianSplatVisual';
  // GSMesh's quad geometry bounds describe a single unit billboard, not the
  // shader-transformed splat cloud. Never erroneously cull the entire world.
  object.traverse(node=>{if(node.isMesh)node.frustumCulled=false;});
  let disposed=false;
  return {
    object,
    format:'spz',
    splatCount:decoded.splatCount,
    sourceSplatCount:decoded.sourceSplatCount,
    sampled:decoded.sampled,
    payloadBytes:decoded.payloadBytes,
    dispose(){if(disposed)return;disposed=true;disposeObject3D(object);}
  };
}
