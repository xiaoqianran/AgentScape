import {it,expect} from 'vitest';
import {SpzWriter} from '@sparkjsdev/spark';
import {partitionGaussianFeatures} from '../../dev/gaussian-feature-partition.mjs';
import {mergeGaussianMoments} from '../../dev/gaussian-moment-aggregation.mjs';
import {buildGaussianHierarchy} from '../../dev/build-gaussian-hierarchy.mjs';
import {parseGaussianHierarchy} from '../../modules/rendering/GaussianHierarchyCut.js';
import {decodeGaussianPage} from '../../modules/rendering/GaussianPageManifest.js';
it('partitions interleaved appearance at equal position, preserves every row once and exact budget',()=>{
 const count=67,indices=Uint32Array.from({length:count},(_,i)=>i);
 const data={position:new Float32Array(count*4),color:new Float32Array(count*4),covariance:new Float32Array(count*8),
   harmonics:[new Float32Array(count*9)]};
 for(let i=0;i<count;i++){
   data.color.set(i%2?[1,0,0,.8]:[0,0,1,.8],i*4);
   data.covariance.set([.01,0,0,0,.01,0,.01,0],i*8);data.harmonics[0].fill(i%2?.2:-.2,i*9,(i+1)*9);
 }
 const result=partitionGaussianFeatures(data,indices,{stride:4}),again=partitionGaussianFeatures(data,indices,{stride:4});
 expect(result).toEqual(again);expect(result).toHaveLength(Math.ceil(count/4));
 expect(result.flatMap(g=>Array.from(g)).sort((a,b)=>a-b)).toEqual([...indices]);
 const mixed=groups=>groups.reduce((n,g)=>n+(g.some(i=>i%2===0)&&g.some(i=>i%2===1)?1:0),0);
 const baseline=Array.from({length:Math.ceil(count/4)},(_,i)=>indices.subarray(i*4,(i+1)*4));
 expect(mixed(result)).toBeLessThan(mixed(baseline)/3);
 expect(result.every(g=>g.length>0&&g.length<=4)).toBe(true);
});
it('preserves SH3 leaf bytes and page counts with adaptive aggregation',async()=>{
 const writer=new SpzWriter({numSplats:67,shDegree:3});
 for(let i=0;i<67;i++){
  writer.setCenter(i,1+(i%7)*.03,1+Math.floor(i/7)*.03,1+(i%2)*.04);
  writer.setAlpha(i,.8);writer.setRgb(i,i%2?.8:.1,.3,i%2?.1:.8);writer.setScale(i,.05,.04,.02);writer.setQuat(i,0,0,0,1);
  writer.setSh(i,...[9,15,21].map(n=>new Float32Array(n).fill(i%2?.2:-.2)));
 }
 const bytes=await writer.finalize(),sample=await buildGaussianHierarchy(bytes),adaptive=await buildGaussianHierarchy(bytes,{aggregation:'adaptive'});
 const a=parseGaussianHierarchy(sample.manifest,'https://example.invalid/'),b=parseGaussianHierarchy(adaptive.manifest,'https://example.invalid/');
 expect(a.nodes.size).toBe(b.nodes.size);
 for(const node of b.nodes.values()){
  expect(node.page.splatCount).toBe(a.nodes.get(node.id).page.splatCount);
  await decodeGaussianPage({data:adaptive.files.get(node.id+'.spz'),page:node.page});
  if(!node.children.length)expect(node.page.sha256).toBe(a.nodes.get(node.id).page.sha256);
 }
});

it('limits weighted spatial variance growth relative to the original Morton window',()=>{
 const n=64,indices=Uint32Array.from({length:n},(_,i)=>i);
 const data={position:new Float32Array(n*4),color:new Float32Array(n*4),covariance:new Float32Array(n*8)};
 for(let i=0;i<n;i++){
   data.position.set([i*.025,Math.sin(i)*.04,0,0],i*4);
   data.color.set(i%2?[1,0,0,.8]:[0,0,1,.8],i*4);
   data.covariance.set([.01,0,0,0,.01,0,.01,0],i*8);
 }
 const variance=groups=>groups.reduce((sum,group)=>{
   const center=[0,1,2].map(a=>group.reduce((v,i)=>v+data.position[i*4+a],0)/group.length);
   return sum+group.reduce((v,i)=>v+center.reduce((s,x,a)=>s+(data.position[i*4+a]-x)**2,0),0);
 },0);
 const baseline=Array.from({length:n/4},(_,i)=>indices.subarray(i*4,i*4+4));
 const adaptive=partitionGaussianFeatures(data,indices,{stride:4});
 expect(variance(adaptive)).toBeLessThanOrEqual(variance(baseline)*1.02+1e-10);
});
