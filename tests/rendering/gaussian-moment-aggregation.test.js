import {it,expect} from 'vitest';
import {Matrix3,Matrix4,Vector3,Quaternion} from 'three';
import {SpzReader,SpzWriter} from '@sparkjsdev/spark';
import {mergeGaussianMoments,covarianceToSpz} from '../../dev/gaussian-moment-aggregation.mjs';
import {buildGaussianHierarchy} from '../../dev/build-gaussian-hierarchy.mjs';
import {parseGaussianHierarchy} from '../../modules/rendering/GaussianHierarchyCut.js';
import {decodeGaussianPage} from '../../modules/rendering/GaussianPageManifest.js';

it('preserves weighted center, covariance and DC color at large world coordinates',()=>{
 const data={position:new Float32Array([1000000,0,0,0,1000002,0,0,0]),color:new Float32Array([1,0,0,.5,0,0,1,.5]),covariance:new Float32Array([1,0,0,0,1,0,1,0,1,0,0,0,1,0,1,0])};
 const merged=mergeGaussianMoments(data,[0,1]);
 expect(merged.center).toEqual([1000001,0,0]);expect(merged.color).toEqual([.5,0,.5]);
 expect(merged.covariance).toEqual([2,0,0,1,0,1]);
 expect(merged.alpha).toBeGreaterThan(0);expect(merged.alpha).toBeLessThan(1);
});
it('reconstructs a rotated anisotropic positive definite covariance',()=>{
 const input=[4,1.2,-.3,2,.4,1],{scale,rotation}=covarianceToSpz(input);
 const matrix=new Matrix4().compose(new Vector3(),new Quaternion(...rotation),new Vector3(...scale));
 const basis=new Matrix3().setFromMatrix4(matrix),a=new Matrix3().multiplyMatrices(basis,basis.clone().transpose()).elements;
 const recovered=[a[0],a[1],a[2],a[4],a[5],a[8]];
 recovered.forEach((x,i)=>expect(x).toBeCloseTo(input[i],8));
});
it('preserves the leaf assets and exact page count budget for SH0',async()=>{
 const writer=new SpzWriter({numSplats:32,shDegree:0});
 for(let i=0;i<32;i++){writer.setCenter(i,1+i*.02,1,1);writer.setAlpha(i,.7);writer.setRgb(i,.3,.5,.7);writer.setScale(i,.025,.04,.05);writer.setQuat(i,0,0,0,1);}
 const bytes=await writer.finalize(),sample=await buildGaussianHierarchy(bytes),merged=await buildGaussianHierarchy(bytes,{aggregation:'moments'});
 const a=parseGaussianHierarchy(sample.manifest,'https://example.invalid/'),b=parseGaussianHierarchy(merged.manifest,'https://example.invalid/');
 expect(a.nodes.size).toBe(b.nodes.size);
 for(const n of b.nodes.values()){
  expect(n.page.splatCount).toBe(a.nodes.get(n.id).page.splatCount);
  await decodeGaussianPage({page:n.page,data:merged.files.get(n.id+'.spz')});
  if(!n.children.length)expect(n.page.sha256).toBe(a.nodes.get(n.id).page.sha256);
 }

});

it('matches weighted SH1-3 means in the same basis even for anisotropic rotated splats',()=>{
 const data={position:new Float32Array([1,0,0,0,2,0,0,0]),color:new Float32Array([1,0,0,.25,0,0,1,.75]),covariance:new Float32Array([2,.2,0,0,1,0,1,0,2,.2,0,0,1,0,1,0]),
   harmonics:[9,15,21].map((n,b)=>Float32Array.from({length:2*n},(_,j)=>j<n?(b+1)*.1:-(b+1)*.1))};
 const result=mergeGaussianMoments(data,[0,1]);
 expect(result.harmonics.map(a=>a.length)).toEqual([9,15,21]);
 result.harmonics.forEach((band,b)=>band.forEach(v=>expect(v).toBeCloseTo(-(b+1)*.05,7)));
});
it.each([1,2,3])('round-trips SH degree %i, preserving leaf hashes and coefficient means',async degree=>{
 const n=16,writer=new SpzWriter({numSplats:n,shDegree:degree});
 const sizes=[9,15,21].slice(0,degree);
 for(let i=0;i<n;i++){
  writer.setCenter(i,1+i*.02,1,1);writer.setAlpha(i,.7);writer.setRgb(i,.3,.5,.7);writer.setScale(i,.025,.04,.05);writer.setQuat(i,0,0,0,1);
  writer.setSh(i,...sizes.map((size,b)=>Float32Array.from({length:size},(_,j)=>.1*(b+1)*Math.sin(j+.2)+.04*(i%2?1:-1))));
 }
 const bytes=await writer.finalize(),sample=await buildGaussianHierarchy(bytes),merged=await buildGaussianHierarchy(bytes,{aggregation:'moments'});
 const a=parseGaussianHierarchy(sample.manifest,'https://example.invalid/'),b=parseGaussianHierarchy(merged.manifest,'https://example.invalid/');
 expect(b.shDegree).toBe(degree);
 const read=async bytes=>{
  const r=new SpzReader({fileBytes:bytes}),rows=[];
  try{await r.parseHeader();await r.parseSplats(undefined,undefined,undefined,undefined,undefined,(i,...bands)=>rows[i]=bands.slice(0,degree).map(x=>Array.from(x)));return rows;}
  finally{await r.reader.reader.cancel().catch(()=>{});}
 };
 const original=await read(bytes);
 for(const node of b.nodes.values()){
  expect(node.page.splatCount).toBe(a.nodes.get(node.id).page.splatCount);
  const pageBytes=merged.files.get(node.id+'.spz');
  await decodeGaussianPage({page:node.page,data:pageBytes});
  if(!node.children.length)expect(node.page.sha256).toBe(a.nodes.get(node.id).page.sha256);
  else if(node.depth===0){
    const values=await read(pageBytes);expect(values).toHaveLength(1);
    values[0].forEach((band,k)=>band.forEach((v,j)=>{
      const mean=original.reduce((s,row)=>s+row[k][j],0)/n;
      // Spark SPZ uses 5-bit SH1, 4-bit SH2/3 buckets.
      expect(v).toBe((SpzWriter.quantizeSh(mean,k===0?5:4)-128)/128);
      expect(Math.abs(v-mean)).toBeLessThanOrEqual(k===0? .036:.067);
    }));
  }
 }
});
