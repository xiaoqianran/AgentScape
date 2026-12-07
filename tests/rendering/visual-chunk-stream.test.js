import { expect, it, vi } from 'vitest';
import { Group } from 'three';
import { VisualChunkStream } from '../../modules/rendering/spatial/VisualChunkStream.js';

it('keeps cancelled loads inside the concurrency budget and releases stale results once', async () => {
  const parent = new Group();
  const requests = [];
  const release = vi.fn();
  const stream = new VisualChunkStream({ parent, release, concurrency: 1,
    load: (key, signal) => new Promise(resolve => requests.push({ key, signal, resolve })) });
  stream.update(['west', 'east']);
  stream.update(['east']);
  stream.update(['west', 'east']);
  expect(requests).toHaveLength(1);
  expect(requests[0].signal.aborted).toBe(true);
  const stale = new Group();
  requests[0].resolve(stale);
  await Promise.resolve();
  expect(release).toHaveBeenCalledWith(stale);
  expect(parent.children).toHaveLength(0);
  stream.update(['east']);
  const east = new Group();
  requests[1].resolve(east);
  await Promise.resolve();
  expect(parent.children).toEqual([east]);
  stream.update(['north']);
  stream.dispose();
  stream.dispose();
  requests[2].resolve(new Group());
  await Promise.resolve();
  stream.update(['north']);
  expect(requests).toHaveLength(3);
  expect(parent.children).toHaveLength(0);
  expect(release).toHaveBeenCalledTimes(3);
});

it('reports failures once per visit and permits loading on re-entry', async () => {
  const onError = vi.fn();
  const load = vi.fn().mockRejectedValueOnce(Error('decode')).mockResolvedValue(new Group());
  const stream = new VisualChunkStream({ parent: new Group(), load, release: vi.fn(), onError });
  stream.update([1]);
  await Promise.resolve();
  stream.update([1]);
  expect(load).toHaveBeenCalledTimes(1);
  expect(onError).toHaveBeenCalledTimes(1);
  stream.update([]);
  stream.update([1]);
  await Promise.resolve();
  expect(stream.parent.children).toHaveLength(1);
  stream.dispose();
});

it('keeps boundary chunks without allocating unvisited neighbors', async () => {
  const load = vi.fn(() => Promise.resolve(new Group()));
  const release = vi.fn();
  const stream = new VisualChunkStream({ parent: new Group(), load, release });
  stream.update(['west']);
  stream.update([], ['west', 'east']);
  await Promise.resolve();
  stream.update(['west'], ['east']);
  expect(load).toHaveBeenCalledTimes(1);
  expect(stream.parent.children).toHaveLength(1);
  stream.update([], ['east']);
  expect(release).toHaveBeenCalledTimes(1);
  stream.dispose();
});

it('keeps reservation through attachment and discards an object if the world closes in its added callback',()=>{
  const parent=new Group(),object=new Group(),release=vi.fn();
  const stream=new VisualChunkStream({parent,release,load:()=>object,maxChunks:1,maxBytes:10,estimateBytes:()=>10});
  object.addEventListener('added',()=>{expect(stream.status().reservedBytes).toBe(10);stream.dispose();});
  stream.update(['a']);
  expect(stream.status()).toMatchObject({closed:true,pending:0,resident:0,reservedBytes:0,discarded:1});
  expect(parent.children).toEqual([]);expect(release).toHaveBeenCalledExactlyOnceWith(object);
});
it('never publishes a stale page or starts stale keys after reentrant selection',()=>{
  const parent=new Group(),a=new Group(),b=new Group(),release=vi.fn();
  const load=vi.fn(key=>key==='a'?a:b);
  const stream=new VisualChunkStream({parent,load,release,maxChunks:2,maxBytes:20,estimateBytes:()=>10});
  a.addEventListener('added',()=>stream.update(['b']));
  stream.update(['a','stale']);
  expect(stream.status().residentIds).toEqual(['b']);
  expect(parent.children).toEqual([b]);expect(load.mock.calls.map(c=>c[0])).toEqual(['a','b']);
  expect(release).toHaveBeenCalledExactlyOnceWith(a);
  stream.dispose();
});
it('keeps eviction budget until release returns and blocks new admissions on a release fault',()=>{
  const parent=new Group(),load=vi.fn(()=>new Group());
  let during;
  const stream=new VisualChunkStream({parent,load,maxChunks:1,maxBytes:10,estimateBytes:()=>10,
    release:()=>{during=stream.update(['b']);throw Error('release failed');}});
  stream.update(['a']);stream.update(['b']);
  expect(during.reservedBytes).toBe(10);expect(load).toHaveBeenCalledTimes(1);
  expect(stream.status()).toMatchObject({faulted:true,resident:0,reservedBytes:10,unreleasedBytes:10});
});
it('records the actual size of a discarded oversized late page if its release fails',async()=>{
  let resolve;
  const stream=new VisualChunkStream({parent:new Group(),load:()=>new Promise(r=>{resolve=r}),release:()=>{throw Error('release failed');},
    estimateBytes:()=>10,measureBytes:r=>r.bytes,objectOf:r=>r.object,maxBytes:10});
  stream.update(['a']);stream.update([]);
  resolve({object:new Group(),bytes:30});await Promise.resolve();
  expect(stream.status()).toMatchObject({faulted:true,pending:0,resident:0,unreleasedBytes:30,reservedBytes:30,discarded:1});
});
it('settles a throwing then accessor instead of leaking the reservation',()=>{
  const stream=new VisualChunkStream({parent:new Group(),load:()=>Object.defineProperty({},'then',{get(){throw Error('then failed');}}),
    release:vi.fn(),estimateBytes:()=>10,maxBytes:10});
  expect(()=>stream.update(['a'])).not.toThrow();
  expect(stream.status()).toMatchObject({failed:['a'],pending:0,resident:0,reservedBytes:0,errors:1});
});

it('does not mark an object detached by its added callback as a resident page',()=>{
  const parent=new Group(),object=new Group(),release=vi.fn();
  const stream=new VisualChunkStream({parent,release,load:()=>object,maxChunks:1,maxBytes:10,estimateBytes:()=>10});
  object.addEventListener('added',()=>object.removeFromParent());
  stream.update(['a']);
  expect(stream.status()).toMatchObject({ready:false,resident:0,pending:0,reservedBytes:0,failed:['a'],errors:1});
  expect(parent.children).toEqual([]);expect(release).toHaveBeenCalledExactlyOnceWith(object);
});
