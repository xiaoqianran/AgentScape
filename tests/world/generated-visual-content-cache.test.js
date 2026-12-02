import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {afterEach,describe,it,expect,vi} from 'vitest';
import {VisualContentCache} from '../../modules/world/generated/VisualContentCache.js';

const sha=data=>createHash('sha256').update(data).digest('hex');
const bytes=(n=4,v=1)=>new Uint8Array(n).fill(v);
const source=(data,url='https://example.invalid/tile.glb')=>({url,bytes:data.length,sha256:sha(data)});
const wait=fn=>vi.waitFor(fn,{interval:1,timeout:3000});
afterEach(()=>vi.unstubAllGlobals());

describe('VisualContentCache',()=>{
  it('deduplicates real HTTP downloads across mirrors, isolates subscriber cancellation and returns independent buffers',async()=>{
    const data=bytes(8,7),cache=new VisualContentCache({maxBytes:32}),calls=[];
    let reply;
    const server=createServer((req,res)=>{calls.push(req.url);reply=()=>{res.writeHead(200,{'Content-Length':data.length});res.end(data);};});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port;
    try{
      const a=new AbortController();
      const first=cache.read(source(data,url+'/first.glb'),{signal:a.signal}).catch(e=>e);
      const second=cache.read(source(data,url+'/mirror.glb'));
      await wait(()=>expect(calls).toEqual(['/first.glb']));
      expect(cache.status()).toMatchObject({inFlight:1,reservedBytes:8,coalesced:1});
      a.abort();expect(await first).toMatchObject({name:'AbortError'});
      reply();const result=await second;
      expect(result).toEqual(data);
      result[0]=99;
      structuredClone(result,{transfer:[result.buffer]});
      expect(await cache.read(source(data,url+'/third.glb'))).toEqual(data);
      expect(calls).toEqual(['/first.glb']);
      expect(cache.status()).toMatchObject({entries:1,bytes:8,reservedBytes:0,hits:1,networkLoads:1,canceled:1,avoidedNetworkBytes:16});
    }finally{cache.clear();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
  });

  it('never admits failed integrity and never substitutes cached content for supplied local data',async()=>{
    const cache=new VisualContentCache({maxBytes:16}),data=bytes(),s=source(data);
    const fetcher=vi.fn().mockImplementationOnce(async()=>new Response(bytes(4,9))).mockImplementation(async()=>new Response(data));
    vi.stubGlobal('fetch',fetcher);
    await expect(cache.read(s)).rejects.toMatchObject({code:'VISUAL_CHUNK_HASH_MISMATCH'});
    expect(cache.status()).toMatchObject({entries:0,bytes:0,reservedBytes:0,failed:1});
    expect(await cache.read(s)).toEqual(data);
    await expect(cache.read({...s,data:bytes(4,9)})).rejects.toMatchObject({code:'VISUAL_CHUNK_HASH_MISMATCH'});
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(cache.status().hits).toBe(0);
    cache.clear();
  });

  it('evicts least-recently-used entries within independent byte and entry limits',async()=>{
    const cache=new VisualContentCache({maxBytes:8,maxEntries:2});
    const records=[bytes(4,1),bytes(4,2),bytes(4,3)].map((data,i)=>({data,source:source(data,'https://example.invalid/'+i+'.glb')}));
    const fetcher=vi.fn(async url=>new Response(records.find(record=>record.source.url===url).data));
    vi.stubGlobal('fetch',fetcher);
    for(const i of [0,1,0,2,0])await cache.read(records[i].source);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(cache.status()).toMatchObject({entries:2,bytes:8,evictions:1,hits:2,peakBytes:8});
    await cache.read(records[1].source);expect(fetcher).toHaveBeenCalledTimes(4);
    expect(cache.status().totalBytes).toBeLessThanOrEqual(8);
    cache.clear();
  });

  it('aborts the last subscriber while retaining in-flight reservation until provider settlement',async()=>{
    const cache=new VisualContentCache({maxBytes:8}),data=bytes(8);
    let resolveFetch,networkSignal;
    vi.stubGlobal('fetch',vi.fn((_url,{signal})=>{networkSignal=signal;return new Promise(resolve=>resolveFetch=resolve);}));
    const a=new AbortController(),pending=cache.read(source(data),{signal:a.signal}).catch(e=>e);
    await wait(()=>expect(networkSignal).toBeDefined());
    a.abort();expect(await pending).toMatchObject({name:'AbortError'});
    expect(networkSignal.aborted).toBe(true);
    expect(cache.status()).toMatchObject({inFlight:1,reservedBytes:8,entries:0});
    resolveFetch(new Response(data));
    await wait(()=>expect(cache.status()).toMatchObject({inFlight:0,reservedBytes:0,entries:0}));
    cache.clear();
  });

  it('bounds the shared in-flight budget and bypasses saturated or unhashed sources',async()=>{
    const cache=new VisualContentCache({maxBytes:8,maxFlights:1}),data=bytes(8);
    const fetcher=vi.fn(async()=>new Response(data));
    vi.stubGlobal('fetch',fetcher);
    const a=cache.read(source(data)),b=cache.read({url:'https://example.invalid/unhashed.glb'});
    expect(await a).toEqual(data);expect(await b).toEqual(data);
    expect(cache.status()).toMatchObject({networkLoads:1,bypassed:1,entries:1,bytes:8});
    cache.clear();
  });
});

it('does not let a short first subscriber deadline cancel a longer shared download',async()=>{
  const cache=new VisualContentCache({maxBytes:8}),data=bytes(8,4);
  let resolveFetch,networkSignal;
  const fetcher=vi.fn((_url,{signal})=>{networkSignal=signal;return new Promise((resolve,reject)=>{
    resolveFetch=resolve;
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });});
  vi.stubGlobal('fetch',fetcher);
  try{
    const first=cache.read(source(data),{timeoutMs:35}).catch(error=>error);
    const second=cache.read(source(data,'https://example.invalid/mirror.glb'),{timeoutMs:2000});
    expect(await first).toMatchObject({name:'TimeoutError'});
    expect(networkSignal.aborted).toBe(false);
    expect(cache.status()).toMatchObject({inFlight:1,reservedBytes:8,canceled:1});
    resolveFetch(new Response(data));expect(await second).toEqual(data);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.status()).toMatchObject({entries:1,reservedBytes:0,failed:0});
  }finally{cache.clear();}
});
