import {readFile} from 'node:fs/promises';
import {afterEach,describe,it,expect,vi} from 'vitest';
import {VisualDecodeClient} from '../../modules/world/generated/VisualDecodeClient.js';
import {decodeVisualPacket,hydrateVisualPacket,validateVisualPacket} from '../../modules/world/generated/VisualDecodePacket.js';
import {preflightVisualPLY} from '../../modules/world/generated/VisualPlyPreflight.js';

const opts={coordinateSystem:'y-up',metersPerUnit:1,maxGeometryBytes:4096};
const header=(format='ascii',faces=1)=>['ply','format '+format+' 1.0','element vertex 3','property float x','property float y','property float z','element face '+faces,'property list uchar int vertex_indices','end_header',''].join('\n');
const ply=(face='3 0 1 2')=>({format:'ply',data:new TextEncoder().encode(header()+'0 0 0\n1 0 0\n0 0 1\n'+face+'\n')});
const fixture=()=>({format:'glb',data:readFile(new URL('../fixtures/meshopt-triangle.glb',import.meta.url))});
const glb=async()=>({format:'glb',data:Uint8Array.from(await fixture().data)});
const wait=fn=>vi.waitFor(fn,{interval:1,timeout:2000});

class FakeWorker{
  terminated=false;
  postMessage(data,transfer){this.request=structuredClone(data,{transfer});}
  terminate(){this.terminated=true;}
  send(data){this.onmessage?.({data});}
}
afterEach(()=>vi.unstubAllGlobals());
describe('static visual decoder',()=>{
  it('decodes real Meshopt GLB and ASCII/binary PLY with the same validated packet contract',async()=>{
    const ascii=ply();
    const body=new ArrayBuffer(49),view=new DataView(body);
    [0,0,0,1,0,0,0,0,1].forEach((v,i)=>view.setFloat32(i*4,v,true));view.setUint8(36,3);
    [0,1,2].forEach((v,i)=>view.setInt32(37+i*4,v,true));
    const binary={format:'ply',data:Uint8Array.from([...new TextEncoder().encode(header('binary_little_endian')),...new Uint8Array(body)])};
    for(const source of [await glb(),ascii,binary]){
      const packet=await decodeVisualPacket(source,'y-up',1,4096);
      expect(validateVisualPacket(packet,4096).length).toBeGreaterThan(0);
      const geometry=hydrateVisualPacket(packet,4096);
      try{
        expect(Array.from(geometry.attributes.position.array)).toEqual([0,0,0,1,0,0,0,0,1]);
        expect(geometry.attributes.normal.count).toBe(3);
        expect(geometry.boundingSphere.radius).toBeCloseTo(Math.sqrt(.5));
      }finally{geometry.dispose();}
    }
    const client=new VisualDecodeClient({useWorker:false});
    const g=await client.decode(await glb(),undefined,{...opts,coordinateSystem:'z-up',metersPerUnit:2});
    expect(g.attributes.position.getX(1)).toBeCloseTo(2);
    expect(client.status()).toMatchObject({mode:'local',localDecoded:1,busy:0});
    g.dispose();client.dispose();
  });
  it('rejects PLY expansion, malformed scalar/list counts, truncated data and out-of-range indices',()=>{
    expect(()=>preflightVisualPLY(new TextEncoder().encode(header('ascii',99999999)),4096)).toThrow('VISUAL_CHUNK_DECODE_LIMIT');
    expect(()=>preflightVisualPLY(ply('255 0 1 2').data,4096)).toThrow('VISUAL_PLY_LIST_INVALID');
    expect(()=>preflightVisualPLY(ply('300e-2 0 1 2').data,4096)).toThrow('VISUAL_PLY_BODY_INVALID');
    expect(()=>preflightVisualPLY(ply('3 0 1 4').data,4096)).toThrow('VISUAL_PLY_INDEX_INVALID');
    expect(()=>preflightVisualPLY(ply('3 0 1').data,4096)).toThrow('VISUAL_PLY_BODY_INVALID');
  });
  it('transfers owned input, reuses a worker and wraps output without a second geometry copy',async()=>{
    vi.stubGlobal('Worker',FakeWorker);
    const workers=[],client=new VisualDecodeClient({createWorker:()=>{const worker=new FakeWorker();workers.push(worker);return worker;}});
    try{
      client.prepare();client.prepare();
      expect(client.status()).toMatchObject({workers:1,busy:0,workerStarts:1});
      const source=await glb(),pending=client.decode(source,undefined,opts),w=workers[0];
      expect(source.data.byteLength).toBe(0);
      const packet=await decodeVisualPacket(w.request.source,'y-up',1,4096);
      w.send({id:w.request.id,packet,decodeMs:2});
      const geometry=await pending;
      expect(geometry.attributes.position.array).toBe(packet.attributes.find(a=>a.name==='position').array);
      geometry.dispose();
      const second=client.decode(await glb(),undefined,opts);
      w.send({id:w.request.id,packet,decodeMs:1});(await second).dispose();
      expect(client.status()).toMatchObject({workerDecoded:2,workers:1,workerStarts:1,busy:0});
    }finally{client.dispose();}
    expect(workers[0].terminated).toBe(true);
  });
  it('terminates in-flight work on cancellation, ignores late packets and recovers with a new worker',async()=>{
    vi.stubGlobal('Worker',FakeWorker);
    const workers=[],client=new VisualDecodeClient({createWorker:()=>{const w=new FakeWorker();workers.push(w);return w;}});
    try{
      const controller=new AbortController(),pending=client.decode(await glb(),controller.signal,opts);
      const first=workers[0],late=first.onmessage;
      controller.abort();await expect(pending).rejects.toMatchObject({name:'AbortError'});
      expect(first.terminated).toBe(true);
      const packet=await decodeVisualPacket(first.request.source,'y-up',1,4096);
      const retry=client.decode(await glb(),undefined,opts),second=workers[1];
      late({data:{id:first.request.id,packet,decodeMs:1}});
      second.send({id:first.request.id,packet,decodeMs:1});
      expect(client.status().busy).toBe(1);
      second.send({id:second.request.id,packet,decodeMs:1});(await retry).dispose();
      expect(client.status()).toMatchObject({workerDecoded:1,canceled:1,workerStarts:2});
    }finally{client.dispose();}
  });
  it('rejects malformed packets, timeouts and disposal while busy',async()=>{
    vi.stubGlobal('Worker',FakeWorker);
    const workers=[],client=new VisualDecodeClient({timeoutMs:20,createWorker:()=>{const w=new FakeWorker();workers.push(w);return w;}});
    try{
      const a=client.decode(await glb(),undefined,opts);
      workers[0].send({id:workers[0].request.id,packet:{},decodeMs:1});
      await expect(a).rejects.toMatchObject({code:'VISUAL_DECODE_PACKET_INVALID'});
      expect(workers[0].terminated).toBe(true);
      await expect(client.decode(await glb(),undefined,opts)).rejects.toMatchObject({code:'VISUAL_DECODE_TIMEOUT'});
      expect(workers[1].terminated).toBe(true);
      const c=client.decode(await glb(),undefined,opts);
      client.dispose();await expect(c).rejects.toMatchObject({code:'VISUAL_DECODE_CANCELED'});
      expect(client.status()).toMatchObject({closed:true,workers:0,busy:0,workerTerminations:3});
    }finally{client.dispose();}
  });
});
