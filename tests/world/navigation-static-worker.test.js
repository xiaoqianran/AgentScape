import {afterEach,describe,expect,it,vi} from 'vitest';
import {StaticTileWorkerClient,shouldUseStaticWorker} from '../../modules/navigation/StaticTileWorkerClient.js';

class FakeWorker {
  terminated=false;
  postMessage(data,transfer){this.request=structuredClone(data,{transfer});}
  terminate(){this.terminated=true;}
  send(data){this.onmessage?.({data});}
}
const settings={cs:.15,tileSize:32};
const input=()=>[{positions:new Float32Array([-24,0,-24,24,0,24,24,0,-24]),indices:new Uint32Array([0,1,2])}];
const reply=(id,{compatible=false,dirty=[0,1],patches=dirty.map(index=>({index,layers:[new Uint8Array([index+1])]})),signature='fixture'}={})=>({
  id,plan:{signature,origin:[0,0,0],top:4,nx:2,nz:1,span:4.8,border:.75,dirty,compatible},patches,planMs:1,rasterMs:2
});
function fixture(timeoutMs=1000){
  const workers=[];
  const client=new StaticTileWorkerClient({timeoutMs,createWorker:()=>{const w=new FakeWorker();workers.push(w);return w;}});
  return {client,workers};
}
afterEach(()=>vi.unstubAllGlobals());
describe('StaticTileWorkerClient',()=>{
  it('transfers copies, retains the committed layers and advances the base on unchanged geometry',async()=>{
    const {client,workers}=fixture(),geometry=input();
    try{
      const first=client.prepare(geometry,settings,64,null),w=workers[0];
      expect(w.request.geometry[0].positions).toEqual(geometry[0].positions);
      expect(geometry[0].positions.byteLength).toBe(36);
      w.send(reply(w.request.id));
      const a=await first;
      expect(a.compressedBytes).toBe(2);
      const next=client.prepare(geometry,settings,64,a.plan);
      expect(w.request.base).toBe(a.plan.workerId);
      w.send(reply(w.request.id,{compatible:true,dirty:[1],patches:[{index:1,layers:[new Uint8Array([7,8])]}]}));
      const b=await next;
      expect(b.plan.layers[0]).toBe(a.plan.layers[0]);
      expect(a.plan.layers[1][0]).toEqual(new Uint8Array([2]));
      expect(b.plan.layers[1][0]).toEqual(new Uint8Array([7,8]));
      const unchanged=client.prepare(geometry,settings,64,b.plan);
      w.send(reply(w.request.id,{compatible:true,dirty:[]}));
      const c=await unchanged;
      expect(c.plan.layers[1]).toBe(b.plan.layers[1]);
      expect(c.plan.workerId).not.toBe(b.plan.workerId);
      expect(workers).toHaveLength(1);
    }finally{client.dispose();}
    expect(workers[0].terminated).toBe(true);
  });
  it('cancels in-flight work, ignores stale messages and starts a fresh worker',async()=>{
    const {client,workers}=fixture();
    try{
      const a=client.prepare(input(),settings,64,null);
      const obsolete=workers[0],handler=obsolete.onmessage;
      client.cancel();
      await expect(a).rejects.toMatchObject({code:'NAVMESH_CHANGED_DURING_BUILD'});
      expect(obsolete.terminated).toBe(true);
      const b=client.prepare(input(),settings,64,null),w=workers[1];
      handler({data:reply(obsolete.request.id)});
      w.send(reply(obsolete.request.id));
      expect(client.pending.id).toBe(w.request.id);
      w.send(reply(w.request.id));
      await expect(b).resolves.toMatchObject({compressedBytes:2});
    }finally{client.dispose();}
  });
  it('rejects incomplete or incompatible patches and terminates the producer',async()=>{
    const {client,workers}=fixture();
    try{
      let a=client.prepare(input(),settings,64,null);
      workers[0].send(reply(workers[0].request.id,{dirty:[0]}));
      await expect(a).rejects.toMatchObject({code:'NAVIGATION_WORKER_RESULT_INVALID'});
      expect(workers[0].terminated).toBe(true);
      a=client.prepare(input(),settings,64,null);
      workers[1].send(reply(workers[1].request.id,{compatible:true,dirty:[]}));
      await expect(a).rejects.toMatchObject({code:'NAVIGATION_WORKER_BASE_MISMATCH'});
      expect(workers[1].terminated).toBe(true);
    }finally{client.dispose();}
  });
  it('bounds unresponsive workers and handles message errors',async()=>{
    const {client,workers}=fixture(10);
    try{
      await expect(client.prepare(input(),settings,64,null)).rejects.toMatchObject({code:'NAVIGATION_WORKER_TIMEOUT'});
      expect(workers[0].terminated).toBe(true);
      const a=client.prepare(input(),settings,64,null);
      workers[1].onmessageerror();
      await expect(a).rejects.toMatchObject({code:'NAVIGATION_WORKER_MESSAGE_FAILED'});
      expect(workers[1].terminated).toBe(true);
    }finally{client.dispose();}
  });
  it('keeps small worlds and unsupported environments on the local path',()=>{
    vi.stubGlobal('Worker',FakeWorker);
    expect(shouldUseStaticWorker(input(),settings,64)).toBe(true);
    expect(shouldUseStaticWorker([{positions:new Float32Array([0,0,0,2,0,2]),indices:new Uint32Array([0,1])}],settings,64)).toBe(false);
    expect(shouldUseStaticWorker(input(),settings,Infinity)).toBe(false);
    vi.stubGlobal('Worker',undefined);
    expect(shouldUseStaticWorker(input(),settings,64)).toBe(false);
  });
});
