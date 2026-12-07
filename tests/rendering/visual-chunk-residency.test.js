import {describe,expect,it,vi} from 'vitest';
import {Group} from 'three';
import {VisualChunkResidency} from '../../modules/rendering/VisualChunkResidency.js';
const chunk=(id,x,bytes=100)=>({id,x,z:0,bytes});
const resource=(bytes=100)=>({object:new Group(),bytes,dispose:vi.fn()});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
const flush=async()=>{await Promise.resolve();await Promise.resolve();};

describe('VisualChunkResidency',()=>{
  it('selects nearest resources within both limits, evicts and retains with hysteresis',()=>{
    const parent=new Group(),loaded=new Map();
    const partition=new VisualChunkResidency({parent,chunks:[chunk('a',0),chunk('b',10),chunk('c',20),chunk('big',1,300)],radius:12,retention:4,maxChunks:3,maxBytes:200,maxStarts:1,
      load:c=>{const r=resource(c.bytes);loaded.set(c.id,r);return r;}});
    expect(partition.update(0,0)).toMatchObject({residentIds:['a'],reservedBytes:100,ready:false});
    expect(partition.update(0,0)).toMatchObject({residentIds:['a','b'],reservedBytes:200,ready:true});
    expect(partition.update(13,0).residentIds).toContain('b');
    expect(partition.update(30,0).residentIds).toEqual(['c']);
    expect(loaded.get('a').dispose).toHaveBeenCalledTimes(1);
    expect(loaded.get('b').dispose).toHaveBeenCalledTimes(1);
    partition.dispose();partition.dispose();
    expect(parent.children).toHaveLength(0);
    expect(loaded.get('c').dispose).toHaveBeenCalledTimes(1);
    expect(partition.status()).toMatchObject({closed:true,resident:0,reservedBytes:0});
  });
  it('keeps abort-ignoring work reserved until settled and rejects late resources',async()=>{
    const parent=new Group(),a=deferred(),b=deferred(),c=deferred(),signals=new Map();
    const map={a,b,c};
    const partition=new VisualChunkResidency({parent,chunks:[chunk('a',0),chunk('b',1),chunk('c',100)],radius:5,retention:0,maxChunks:2,maxConcurrent:2,maxBytes:200,maxStarts:3,
      load:(ch,{signal})=>{signals.set(ch.id,signal);return map[ch.id].promise;}});
    expect(partition.update(0,0)).toMatchObject({pending:2,reservedBytes:200});
    expect(partition.update(100,0)).toMatchObject({pending:2,resident:0,canceled:2,reservedBytes:200});
    expect(signals.get('a').aborted).toBe(true);expect(signals.get('b').aborted).toBe(true);expect(signals.has('c')).toBe(false);
    const late=resource();a.resolve(late);await flush();
    expect(late.dispose).toHaveBeenCalledTimes(1);
    expect(partition.update(100,0)).toMatchObject({pending:2,reservedBytes:200});
    expect(signals.has('c')).toBe(true);
    partition.dispose();const afterClose=resource();c.resolve(afterClose);b.reject(new Error('aborted'));await flush();
    expect(afterClose.dispose).toHaveBeenCalledTimes(1);
    expect(parent.children).toHaveLength(0);
    expect(partition.status()).toMatchObject({pending:0,resident:0,reservedBytes:0,discarded:2,canceled:3,closed:true});
  });
  it('does not reattach an aborted result after returning to the same chunk',async()=>{
    const parent=new Group(),first=deferred();let calls=0;
    const partition=new VisualChunkResidency({parent,chunks:[chunk('a',0)],radius:5,retention:0,maxChunks:1,maxBytes:100,
      load:()=>++calls===1?first.promise:resource()});
    partition.update(0,0);partition.update(100,0);partition.update(0,0);
    expect(calls).toBe(1);
    const stale=resource();first.resolve(stale);await flush();
    expect(stale.dispose).toHaveBeenCalledTimes(1);expect(parent.children).toHaveLength(0);
    expect(partition.update(0,0)).toMatchObject({resident:1,pending:0,loaded:1});
    partition.dispose();
  });
  it('rejects invalid and oversize results without hot-loop retry',()=>{
    const parent=new Group(),oversize=resource(101),load=vi.fn().mockReturnValueOnce(oversize).mockImplementationOnce(()=>{throw new Error('decode failed');}).mockImplementation(()=>resource());
    const partition=new VisualChunkResidency({parent,chunks:[chunk('a',0)],maxBytes:100,load});
    expect(partition.update(0,0)).toMatchObject({failed:['a'],resident:0,errors:1,reservedBytes:0});
    expect(oversize.dispose).toHaveBeenCalledTimes(1);
    partition.update(0,0);expect(load).toHaveBeenCalledTimes(1);
    expect(partition.retry('a')).toBe(true);
    expect(partition.update(0,0)).toMatchObject({failed:['a'],errors:2});
    partition.update(1000,0);
    expect(partition.update(0,0)).toMatchObject({resident:1,ready:true});
    partition.dispose();
  });
  it('fails closed on disposal error instead of reusing an uncertain allocation',()=>{
    const parent=new Group(),bad=resource();bad.dispose.mockImplementation(()=>{throw Error('dispose failed')});
    const load=vi.fn().mockReturnValue(bad);
    const partition=new VisualChunkResidency({parent,chunks:[chunk('a',0),chunk('b',100)],radius:5,maxChunks:1,maxBytes:100,load});
    partition.update(0,0);
    expect(partition.update(100,0)).toMatchObject({faulted:true,unreleasedBytes:100,reservedBytes:100,disposeErrors:1,resident:0,ready:false});
    expect(load).toHaveBeenCalledTimes(1);partition.dispose();
    expect(parent.children).toHaveLength(0);
  });
  it('rejects duplicate descriptors and malformed bounds',()=>{
    expect(()=>new VisualChunkResidency({parent:new Group(),chunks:[chunk('a',0),chunk('a',1)],load:()=>resource()})).toThrow('VISUAL_CHUNK_INVALID');
    expect(()=>new VisualChunkResidency({parent:new Group(),chunks:[],load:()=>resource(),maxBytes:0})).toThrow('VISUAL_PARTITION_BUDGET_INVALID');
  });
});

it('matches exhaustive selection across seeded sparse, dense and elongated worlds',()=>{
  let seed=74813;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
  for(const [sx,sz] of [[1000,1000],[10,10000],[10000,10],[30,30]]){
    const chunks=Array.from({length:2048},(_,i)=>({
      id:'c'+i,x:(random()-.5)*sx,z:(random()-.5)*sz,bytes:1+Math.floor(random()*150)
    }));
    chunks.push({id:'boundary-a',x:25,z:0,bytes:2},{id:'boundary-b',x:0,z:25,bytes:3});
    const partition=new VisualChunkResidency({parent:new Group(),chunks,radius:25,retention:7,maxChunks:12,maxBytes:500,load:c=>resource(c.bytes)});
    const exhaustive=(x,z)=>{
      const candidates=[];
      for(const c of chunks){
        const distance=Math.hypot(c.x-x,c.z-z), request=partition.stream.pending.get(c.id);
        const retained=partition.stream.resident.has(c.id)||Boolean(request&&!request.signal.aborted);
        if(distance<=25+(retained?7:0))candidates.push({c,priority:Math.max(0,distance-(retained?3.5:0))});
      }
      candidates.sort((a,b)=>a.priority-b.priority||(a.c.id<b.c.id?-1:a.c.id>b.c.id?1:0));
      const ids=[];let bytes=0;
      for(const {c} of candidates){if(ids.length>=12)break;if(bytes+c.bytes<=500){ids.push(c.id);bytes+=c.bytes;}}
      return ids;
    };
    try{
      for(let i=0;i<90;i++){
        const [x,z]=i===0?[0,0]:i===1?[1,1]:[(random()-.5)*sx,(random()-.5)*sz];
        expect(partition.select(x,z)).toEqual(exhaustive(x,z));
        partition.update(x,z);
      }
    }finally{partition.dispose();}
  }
});
