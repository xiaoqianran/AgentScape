import {describe,it,expect,vi} from 'vitest';
import {VisualChunkPipeline} from '../../modules/rendering/spatial/VisualChunkPipeline.js';
const encoded=n=>({data:new Uint8Array(n)});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const wait=fn=>vi.waitFor(fn,{interval:1,timeout:2000});

describe('VisualChunkPipeline',()=>{
  it('overlaps independent download and decode permits while bounding encoded bytes',async()=>{
    const downloads=[],decodes=[],releaseDecoded=vi.fn();
    const pipeline=new VisualChunkPipeline({downloadConcurrency:2,decodeConcurrency:1,maxEncodedBytes:12,maxJobs:4,releaseDecoded,
      download:(source,signal)=>{const d=deferred();downloads.push({...d,source,signal});return d.promise;},
      decode:(input,signal)=>{const d=deferred();decodes.push({...d,input,signal});return d.promise;}});
    const jobs=['a','b','c','d'].map(source=>pipeline.load(source,new AbortController().signal,6));
    try{
      await wait(()=>expect(downloads).toHaveLength(2));
      expect(pipeline.status()).toMatchObject({downloading:2,encodedBytes:12,queuedDownload:2,decoding:0});
      downloads[0].resolve(encoded(3));
      await wait(()=>expect(decodes).toHaveLength(1));
      expect(pipeline.status()).toMatchObject({downloading:1,decoding:1,encodedBytes:9});
      downloads[1].resolve(encoded(3));
      await wait(()=>expect(downloads).toHaveLength(3));
      expect(pipeline.status()).toMatchObject({downloading:1,decoding:1,queuedDecode:1,queuedDownload:1,encodedBytes:12});
      decodes[0].resolve({id:'a'});
      await expect(jobs[0]).resolves.toEqual({id:'a'});
      await wait(()=>expect(decodes).toHaveLength(2));
      downloads[2].resolve(encoded(3));
      await wait(()=>expect(downloads).toHaveLength(4));
      downloads[3].resolve(encoded(3));
      decodes[1].resolve({id:'b'});
      await wait(()=>expect(decodes).toHaveLength(3));decodes[2].resolve({id:'c'});
      await wait(()=>expect(decodes).toHaveLength(4));decodes[3].resolve({id:'d'});
      expect(await Promise.all(jobs)).toEqual(['a','b','c','d'].map(id=>({id})));
      expect(pipeline.status()).toMatchObject({encodedBytes:0,downloading:0,decoding:0,decoded:4,downloaded:4,peakDownloading:2,peakDecoding:1,peakEncodedBytes:12});
      expect(releaseDecoded).not.toHaveBeenCalled();
    }finally{pipeline.dispose();}
  });

  it('retains permits for signal-ignoring operations and disposes late decoded output',async()=>{
    const downloads=[],decodes=[],releaseDecoded=vi.fn();
    const pipeline=new VisualChunkPipeline({downloadConcurrency:1,decodeConcurrency:1,maxEncodedBytes:8,maxJobs:3,releaseDecoded,
      download:(_,signal)=>{const d=deferred();downloads.push({...d,signal});return d.promise;},
      decode:(_,signal)=>{const d=deferred();decodes.push({...d,signal});return d.promise;}});
    const a=new AbortController(),b=new AbortController(),c=new AbortController();
    const first=pipeline.load('a',a.signal,8).catch(e=>e),second=pipeline.load('b',b.signal,8).catch(e=>e),third=pipeline.load('c',c.signal,8).catch(e=>e);
    try{
      await wait(()=>expect(downloads).toHaveLength(1));
      c.abort();expect(await third).toMatchObject({name:'AbortError'});
      downloads[0].resolve(encoded(8));await wait(()=>expect(decodes).toHaveLength(1));
      a.abort();
      expect(decodes[0].signal.aborted).toBe(true);
      expect(pipeline.status()).toMatchObject({encodedBytes:8,decoding:1,queuedDownload:1});
      expect(downloads).toHaveLength(1);
      const late={id:'late'};decodes[0].resolve(late);
      expect(await first).toMatchObject({name:'AbortError'});expect(releaseDecoded).toHaveBeenCalledWith(late);
      await wait(()=>expect(downloads).toHaveLength(2));
      pipeline.dispose();expect(downloads[1].signal.aborted).toBe(true);
      expect(pipeline.status().encodedBytes).toBe(8);
      downloads[1].resolve(encoded(8));expect(await second).toBeInstanceOf(Error);
      expect(pipeline.status()).toMatchObject({closed:true,encodedBytes:0,downloading:0,decoding:0,canceled:3});
    }finally{pipeline.dispose();}
  });

  it('rejects oversized encoded results, failed decodes and late resource disposal faults',async()=>{
    const decode=vi.fn().mockRejectedValueOnce(new Error('decode-failed'));
    const pipeline=new VisualChunkPipeline({downloadConcurrency:1,decodeConcurrency:1,maxEncodedBytes:8,maxJobs:2,
      download:async source=>encoded(source),decode,releaseDecoded:vi.fn()});
    try{
      await expect(pipeline.load(9,undefined,8)).rejects.toMatchObject({code:'VISUAL_PIPELINE_ENCODED_LIMIT'});
      expect(decode).not.toHaveBeenCalled();
      await expect(pipeline.load(8,undefined,8)).rejects.toThrow('decode-failed');
      expect(pipeline.status()).toMatchObject({encodedBytes:0,decoding:0,downloading:0,errors:2});
    }finally{pipeline.dispose();}
    const pending=deferred(),a=new AbortController(),releaseDecoded=vi.fn(()=>{throw Error('dispose-failed');});
    const faulty=new VisualChunkPipeline({downloadConcurrency:1,decodeConcurrency:1,maxEncodedBytes:8,maxJobs:2,download:async()=>encoded(8),
      decode:()=>pending.promise,releaseDecoded});
    const first=faulty.load('a',a.signal,8).catch(e=>e),second=faulty.load('b',undefined,8).catch(e=>e);
    await wait(()=>expect(faulty.status().decoding).toBe(1));a.abort();pending.resolve({});
    expect(await first).toBeInstanceOf(Error);expect(await second).toBeInstanceOf(Error);
    expect(faulty.status()).toMatchObject({closed:true,faulted:true,disposeErrors:1,encodedBytes:0});
    await expect(faulty.load('c',undefined,8)).rejects.toMatchObject({code:'VISUAL_PIPELINE_CLOSED'});
  });
});
