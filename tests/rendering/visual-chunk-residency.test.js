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
