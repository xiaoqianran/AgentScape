import {it,expect} from 'vitest';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {SpzWriter} from '@sparkjsdev/spark';
import {buildBalancedGaussianTree,buildScalableGaussianHierarchy} from '../../dev/build-gaussian-scalable.mjs';
import {parseGaussianHierarchy} from '../../modules/rendering/GaussianHierarchyCut.js';
import {decodeGaussianPage} from '../../modules/rendering/GaussianPageManifest.js';
it('balances sparse outliers without empty pages or missing rows',()=>{
 const positions=Float32Array.from({length:129*3},(_,i)=>i%3===0?i===0?10000:Math.floor(i/3)*.001:0);
 const t=buildBalancedGaussianTree(positions,{leafSize:16});
 expect(t.leaves.every(n=>n.count>0&&n.count<=16)).toBe(true);
 expect(t.leaves.reduce((n,l)=>n+l.count,0)).toBe(129);
 expect([...t.order].sort((a,b)=>a-b)).toEqual(Array.from({length:129},(_,i)=>i));
});
it('disk batches preserve all original leaves and exact page hashes independent of batch size',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'gs-balanced-'));
 try{
  const n=97,writer=new SpzWriter({numSplats:n,shDegree:1});
  for(let i=0;i<n;i++){writer.setCenter(i,i*.03125,0,0);writer.setAlpha(i,.8);writer.setRgb(i,.5,.4,.3);writer.setScale(i,.05,.04,.03);writer.setQuat(i,0,0,0,1);writer.setSh(i,new Float32Array(9).fill(.125));}
  const bytes=await writer.finalize(),a=path.join(dir,'a'),b=path.join(dir,'b');
  const x=await buildScalableGaussianHierarchy(bytes,{output:a,leafSize:32,leafBatchRows:32,maxMergeRows:128}),y=await buildScalableGaussianHierarchy(bytes,{output:b,leafSize:32,leafBatchRows:128,maxMergeRows:128});
  expect(x.batches).toBeGreaterThan(y.batches);expect(x.peakBatchRows).toBeLessThanOrEqual(32);expect(x.sourceCount).toBe(n);
  const m=parseGaussianHierarchy(JSON.parse(await readFile(path.join(a,'manifest.json'),'utf8')),'https://example.invalid/'),other=parseGaussianHierarchy(JSON.parse(await readFile(path.join(b,'manifest.json'),'utf8')),'https://example.invalid/');
  const xs=[];
  for(const node of m.nodes.values()){
   expect(node.page.sha256).toBe(other.nodes.get(node.id).page.sha256);
   const decoded=await decodeGaussianPage({data:new Uint8Array(await readFile(path.join(a,node.id+'.spz'))),page:node.page});
   if(!node.children.length)for(let i=0;i<decoded.position.length;i+=4)xs.push(decoded.position[i]);
  }
  expect(xs.sort((a,b)=>a-b)).toEqual(Array.from({length:n},(_,i)=>i*.03125));
  await expect(buildScalableGaussianHierarchy(bytes,{output:a,leafSize:32})).rejects.toThrow('GS_SCALABLE_DEST_EXISTS');
 }finally{await rm(dir,{recursive:true,force:true});}
});
