import { describe,expect,it,vi } from 'vitest';
import { SpzWriter } from '@sparkjsdev/spark';
import { SpzLoader } from 'three-gsmesh';
import { decodeGaussianSpz,gaussianAdmission,gaussianDeviceCapacity } from '../../modules/rendering/GaussianSpzData.js';
import { budgetGaussianData,loadGaussianSplatVisual } from '../../modules/rendering/loadGaussianSplatVisual.js';

async function fixture(count=11,degree=3) {
  const writer=new SpzWriter({numSplats:count,shDegree:degree});
  const sh1=Float32Array.from({length:9},(_,i)=>Math.sin(i)*.25);
  const sh2=Float32Array.from({length:15},(_,i)=>Math.cos(i)*.2);
  const sh3=Float32Array.from({length:21},(_,i)=>Math.sin(i*.3)*.15);
  for(let i=0;i<count;i++){
    writer.setCenter(i,i*.125,Math.sin(i),Math.cos(i)*.5);
    writer.setAlpha(i,.5+i%4*.1);
    writer.setRgb(i,.2,.5,.8);
    writer.setScale(i,.05+i%3*.01,.08,.03);
    writer.setQuat(i,0,Math.sin(i*.2),0,Math.cos(i*.2));
    if(degree)writer.setSh(i,sh1,degree>=2?sh2:undefined,degree>=3?sh3:undefined);
  }
  return writer.finalize();
}

describe('lossless SPZ runtime admission and decoding',()=>{
  it('uses actual storage and workgroup limits rather than a fixed splat count',()=>{
    const limits={maxStorageBufferBindingSize:128*1024*1024,maxBufferSize:256*1024*1024,maxComputeWorkgroupsPerDimension:65535,maxComputeInvocationsPerWorkgroup:256,maxComputeWorkgroupSizeX:256};
    expect(gaussianDeviceCapacity(limits)).toBe(4194304);
    expect(gaussianAdmission(2500000,undefined,limits)).toEqual({sourceSplatCount:2500000,splatCount:2500000,sampled:false});
    expect(gaussianAdmission(6000000,2000000,limits)).toEqual({sourceSplatCount:6000000,splatCount:2000000,sampled:true});
    expect(()=>gaussianAdmission(6000000,undefined,limits)).toThrow('GAUSSIAN_GPU_CAPACITY_EXCEEDED');
    expect(gaussianDeviceCapacity({...limits,maxComputeInvocationsPerWorkgroup:128})).toBe(0);
    expect(gaussianDeviceCapacity({...limits,maxComputeWorkgroupsPerDimension:2})).toBe(512);
  });
  it.each([0,1,2,3])('matches the pinned upstream decoder bit-for-bit at SH degree %i',async degree=>{
    const bytes=await fixture(11,degree);
    const reference=await new SpzLoader({includeSH:true}).parseData(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
    const decoded=await decodeGaussianSpz(bytes);
    expect(decoded.data).toEqual(reference);
    expect(decoded).toMatchObject({sourceSplatCount:11,splatCount:11,sampled:false});
    expect(decoded.payloadBytes).toBe(11*(64+[0,8,24,40][degree]));
    const preview=await decodeGaussianSpz(bytes,{maxSplats:4});
    expect(preview.data).toEqual(budgetGaussianData(reference,4).data);
    expect(preview).toMatchObject({sourceSplatCount:11,splatCount:4,sampled:true});
  });
  it('rejects excessive counts from the header before allocating decoded arrays',async()=>{
    const bytes=await fixture();
    await expect(decodeGaussianSpz(bytes,{limits:{maxStorageBufferBindingSize:32}})).rejects.toMatchObject({
      code:'GAUSSIAN_GPU_CAPACITY_EXCEEDED',sourceSplatCount:11,deviceCapacity:1
    });
    const preview=await decodeGaussianSpz(bytes,{maxSplats:1,limits:{maxStorageBufferBindingSize:32}});
    expect(preview.splatCount).toBe(1);
  });
  it('rejects non-WebGPU renderers before decoding or uploading',async()=>{
    await expect(loadGaussianSplatVisual({source:{url:'x.spz'},renderer:{backend:{isWebGLBackend:true}}})).rejects.toMatchObject({code:'GAUSSIAN_WEBGPU_REQUIRED'});
  });
  it('honors cancellation before decode and in the compressed fetch path',async()=>{
    const signal=AbortSignal.abort();
    await expect(decodeGaussianSpz(new Uint8Array(),{signal})).rejects.toMatchObject({name:'AbortError'});
    await expect(loadGaussianSplatVisual({source:{url:'x.spz'},signal})).rejects.toMatchObject({name:'AbortError'});
  });
  it('keeps the shader-positioned cloud visible and supports idempotent release',async()=>{
    const loaded=await loadGaussianSplatVisual({source:{data:await fixture(),format:'spz'}});
    expect(loaded.splatCount).toBe(11);
    expect(loaded.object.options.sortIntervalFrames).toBe(1);
    const mesh=loaded.object.children[0],dispose=vi.spyOn(mesh.geometry,'dispose');
    expect(mesh.frustumCulled).toBe(false);
    loaded.dispose();loaded.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });
});

it('selects spatial LOD, retaining every near splat and preserving SH rows in global order',async()=>{
  const {selectGaussianSpatialLod}=await import('../../modules/rendering/GaussianSpatialLod.js');
  const bytes=await fixture(40,3),full=await decodeGaussianSpz(bytes);
  const options={focus:[0,0,0],cellSize:1,nearDistance:1,farStride:3};
  const lod=selectGaussianSpatialLod(full.data,options);
  expect(lod.splatCount).toBeLessThan(40);
  expect(lod.lod.nearCells).toBeGreaterThan(0);
  expect(lod).toEqual(selectGaussianSpatialLod(full.data,options));
  for(let i=0;i<lod.splatCount;i++){
    const x=lod.data.position[i*4];
    const row=x/.125;
    expect(lod.data.extra.sh3.slice(i*4,i*4+4)).toEqual(full.data.extra.sh3.slice(row*4,row*4+4));
  }
  for(let i=0;i<8;i++)expect(Array.from(lod.data.position).filter((_,j)=>j%4===0)).toContain(i*.125);
  const visual=await loadGaussianSplatVisual({source:{data:bytes,format:'spz'},spatialLod:options});
  expect(visual.splatCount).toBe(lod.splatCount);expect(visual.lod).toEqual(lod.lod);visual.dispose();
  await expect(decodeGaussianSpz(bytes,{maxDecodedBytes:64})).rejects.toThrow('GAUSSIAN_DECODE_BUDGET_EXCEEDED');
});
