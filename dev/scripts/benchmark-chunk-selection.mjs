import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { cpus } from 'node:os';
import { Group } from 'three';
import { VisualChunkResidency } from '../../modules/rendering/VisualChunkResidency.js';

// CPU selection only: identical descriptors, retention state, budgets and camera path.
const round=n=>Number(n.toFixed(4));
const stats=values=>{
  const ordered=[...values].sort((a,b)=>a-b);
  const q=p=>round(ordered[Math.ceil(ordered.length*p)-1]);
  return {p50:q(.5),p95:q(.95),max:q(1),samples:ordered.length};
};
function scan(partition,x,z){
  const candidates=[], {resident,pending}=partition.stream;
  const {radius,retention,maxChunks,maxBytes}=partition,outerRadius=radius+retention;
  for(const chunk of partition.chunks){
    const dx=chunk.x-x,dz=chunk.z-z;
    if(Math.abs(dx)>outerRadius||Math.abs(dz)>outerRadius)continue;
    const distance=Math.hypot(dx,dz);
    if(distance>outerRadius)continue;
    const request=pending.get(chunk.id);
    const retained=resident.has(chunk.id)||Boolean(request&&!request.signal.aborted);
    if(distance<=radius+(retained?retention:0))
      candidates.push({chunk,priority:Math.max(0,distance-(retained?retention*.5:0))});
  }
  candidates.sort((a,b)=>a.priority-b.priority||(a.chunk.id<b.chunk.id?-1:a.chunk.id>b.chunk.id?1:0));
  const selected=[];let bytes=0;
  for(const {chunk} of candidates){
    if(selected.length>=maxChunks)break;
    if(bytes+chunk.bytes>maxBytes)continue;
    selected.push(chunk.id);bytes+=chunk.bytes;
  }
  return selected;
}
const report=[];
for(const side of [32,128,320]){
  const chunks=Array.from({length:side*side},(_,i)=>({id:'c'+i,x:(i%side)*8,z:Math.floor(i/side)*8,bytes:1024}));
  const before=performance.now();
  const p=new VisualChunkResidency({parent:new Group(),chunks,radius:48,retention:12,maxChunks:24,maxBytes:24576,load:()=>{throw Error('Selection must not load')}});
  const constructionMs=performance.now()-before;
  const positions=Array.from({length:300},(_,i)=>[side*4+Math.sin(i*.07)*side*3.4,side*4+Math.cos(i*.11)*side*3.4]);
  for(const [x,z] of positions)assert.deepEqual(p.select(x,z),scan(p,x,z));
  for(let i=0;i<2;i++)for(const [x,z] of positions){p.select(x,z);scan(p,x,z);}
  const indexed=[],linear=[];
  for(let i=0;i<positions.length;i++){
    const [x,z]=positions[i];
    for(const [fn,samples] of (i%2?[[()=>p.select(x,z),indexed],[()=>scan(p,x,z),linear]]:[[()=>scan(p,x,z),linear],[()=>p.select(x,z),indexed]])){
      const start=performance.now();fn();samples.push(performance.now()-start);
    }
  }
  const a=stats(linear),b=stats(indexed);
  report.push({chunks:chunks.length,constructionMs:round(constructionMs),linear:a,indexed:b,p95Speedup:round(a.p95/b.p95)});
  p.dispose();
}
console.log(JSON.stringify({scope:'CPU chunk selection only; no rendering or loading',cpu:cpus()[0].model,node:process.version,report},null,2));
