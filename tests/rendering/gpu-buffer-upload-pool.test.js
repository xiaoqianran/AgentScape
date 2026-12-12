import {describe,expect,it,vi} from 'vitest';
import {GpuBufferUploadPool} from '../../modules/rendering/spatial/GpuBufferUploadPool.js';

const deferred=()=>{let resolve;const promise=new Promise(ok=>{resolve=ok;});return {promise,resolve};};
function device(){
  return {limits:{maxBufferSize:1024},queue:{writeBuffer:vi.fn(),onSubmittedWorkDone:vi.fn(async()=>{})},
    createBuffer:vi.fn(({size})=>({size,destroy:vi.fn()}))};
}
describe('owned segmented GPU buffer pool',()=>{
  it('segments aligned writes, pads the tail, and keeps one reservation until release',async()=>{
    const gpu=device(),yieldToMain=vi.fn(async()=>{});
    const pool=new GpuBufferUploadPool(gpu,{maxBytes:32,segmentBytes:8,yieldToMain});
    const bytes=Uint8Array.from({length:19},(_,i)=>i+1);
    const result=await pool.upload(bytes,{usage:4});
    expect(result).toMatchObject({size:20,segments:3});
    expect(gpu.createBuffer).toHaveBeenCalledExactlyOnceWith({size:20,usage:12,label:'stream-buffer'});
    expect(gpu.queue.writeBuffer.mock.calls.map(c=>[c[1],[...c[2]]])).toEqual([
      [0,[1,2,3,4,5,6,7,8]],[8,[9,10,11,12,13,14,15,16]],[16,[17,18,19,0]]]);
    expect(yieldToMain).toHaveBeenCalledTimes(2);
    expect(pool.status().reservedBytes).toBe(20);
    await expect(pool.upload(new Uint8Array(16),{usage:4})).rejects.toThrow('GPU_UPLOAD_BUDGET');
    await Promise.all([result.release(),result.release()]);
    expect(result.buffer.destroy).toHaveBeenCalledOnce();
    expect(pool.status()).toMatchObject({reservedBytes:0,entries:0,peakBytes:20});
  });
  it('cancels in-flight upload without publishing a partial buffer and waits for queued writes',async()=>{
    const gpu=device(),gate=deferred(),fence=deferred(),entered=deferred();
    gpu.queue.onSubmittedWorkDone.mockImplementation(()=>fence.promise);
    const pool=new GpuBufferUploadPool(gpu,{maxBytes:32,segmentBytes:8,yieldToMain:()=>{entered.resolve();return gate.promise;}});
    const pending=pool.upload(new Uint8Array(24),{usage:4});
    const rejected=expect(pending).rejects.toThrow('GPU_UPLOAD_CANCELED');
    await entered.promise;
    const closing=pool.dispose();
    gate.resolve();
    await Promise.resolve();await Promise.resolve();
    expect(pool.status().reservedBytes).toBe(24);
    expect(gpu.queue.writeBuffer).toHaveBeenCalledOnce();
    fence.resolve();
    await rejected;await closing;
    expect(pool.status()).toMatchObject({closed:true,reservedBytes:0,entries:0});
    expect(gpu.createBuffer.mock.results[0].value.destroy).toHaveBeenCalledOnce();
  });
  it('returns reservation on allocation failure and rejects new uploads after disposal',async()=>{
    const gpu=device();gpu.createBuffer.mockImplementationOnce(()=>{throw Error('allocation failed');});
    const pool=new GpuBufferUploadPool(gpu,{maxBytes:32,segmentBytes:8});
    await expect(pool.upload(new Uint8Array(16),{usage:4})).rejects.toThrow('allocation failed');
    expect(pool.status().reservedBytes).toBe(0);
    await pool.dispose();
    await expect(pool.upload(new Uint8Array(4),{usage:4})).rejects.toThrow('GPU_UPLOAD_CANCELED');
  });
});
it('handles asynchronous WebGPU validation failures before publishing a buffer',async()=>{
  const gpu=device();
  gpu.pushErrorScope=vi.fn();
  gpu.popErrorScope=vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({message:'out of memory'}).mockResolvedValueOnce(null);
  const pool=new GpuBufferUploadPool(gpu,{maxBytes:32,segmentBytes:8});
  await expect(pool.upload(new Uint8Array(16),{usage:4})).rejects.toThrow('out of memory');
  expect(gpu.queue.writeBuffer).not.toHaveBeenCalled();
  expect(gpu.createBuffer.mock.results[0].value.destroy).toHaveBeenCalledOnce();
  expect(gpu.pushErrorScope).toHaveBeenCalledTimes(3);
  expect(gpu.popErrorScope).toHaveBeenCalledTimes(3);
  expect(pool.status().reservedBytes).toBe(0);
});
