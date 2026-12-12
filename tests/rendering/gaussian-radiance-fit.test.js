import {it,expect} from 'vitest';
import {SpzWriter} from '@sparkjsdev/spark';
import {projectedCovariance,alphaComposite,shBasis,fitGaussianRadiance} from '../../dev/gaussian-radiance-fit.mjs';
import {mergeGaussianMoments} from '../../dev/gaussian-moment-aggregation.mjs';
import {buildGaussianHierarchy} from '../../dev/build-gaussian-hierarchy.mjs';
import {parseGaussianHierarchy} from '../../modules/rendering/GaussianHierarchyCut.js';
import {decodeGaussianPage} from '../../modules/rendering/GaussianPageManifest.js';
it('projects anisotropic covariances with area-preserving blur compensation',()=>{
 const c=[4,0,0,1,0,.25],u=[1,0,0],v=[0,1,0],p=projectedCovariance(c,u,v,1);
 expect(p.xx).toBe(5);expect(p.yy).toBe(2);expect(p.det).toBe(10);
 expect(p.compensation).toBeCloseTo(Math.sqrt(.4),10);
 expect(projectedCovariance(c,[0,1,0],[0,0,1]).det).toBe(.25);
});
it('composites ordered layers with directional occlusion',()=>{
 const a={alpha:.8,color:[1,0,0]},b={alpha:.8,color:[0,0,1]},front=alphaComposite([a,b]),back=alphaComposite([b,a]);
 expect(front.alpha).toBeCloseTo(.96);expect(back.alpha).toBeCloseTo(.96);
 expect(front.rgb[0]).toBeCloseTo(.8);expect(front.rgb[2]).toBeCloseTo(.16);expect(back.rgb[0]).toBeCloseTo(.16);
 expect(shBasis([0,0,1],3)).toHaveLength(16);
});
it('fits a bounded multi-view opacity and SH model without increasing proxy error',()=>{
 const data={position:new Float32Array([0,0,-.04,0,0,0,.04,0]),color:new Float32Array([1,0,0,.8,0,0,1,.8]),covariance:new Float32Array([.01,0,0,0,.01,0,.0004,0,.01,0,0,0,.01,0,.0004,0]),harmonics:[new Float32Array(18),new Float32Array(30),new Float32Array(42)]};
 const indices=[0,1],baseline=mergeGaussianMoments(data,indices),fit=fitGaussianRadiance(data,indices,baseline);
 expect(fit.fit.loss).toBeLessThanOrEqual(fit.fit.baselineLoss);
 expect(fit.fit.loss).toBeLessThan(fit.fit.baselineLoss);
 expect(fit.center).toEqual(baseline.center);expect(fit.rotation).toEqual(baseline.rotation);
 expect(fit.harmonics.map(b=>b.length)).toEqual([9,15,21]);
 expect([...fit.color,...fit.scale,fit.alpha,...fit.harmonics.flatMap(a=>Array.from(a))].every(Number.isFinite)).toBe(true);
 expect(fit.alpha).toBeGreaterThanOrEqual(0);expect(fit.alpha).toBeLessThanOrEqual(1);
});
it('keeps full leaf bytes and hierarchy point budgets for radiance mode',async()=>{
 const writer=new SpzWriter({numSplats:16,shDegree:1});
 for(let i=0;i<16;i++){
  writer.setCenter(i,1+i*.01,1,1+(i%2)*.04);writer.setAlpha(i,.8);writer.setRgb(i,i%2?.8:.1,.3,i%2?.1:.8);writer.setScale(i,.05,.04,.02);writer.setQuat(i,0,0,0,1);writer.setSh(i,new Float32Array(9));
 }
 const bytes=await writer.finalize(),base=await buildGaussianHierarchy(bytes,{aggregation:'moments'}),fit=await buildGaussianHierarchy(bytes,{aggregation:'radiance'});
 const a=parseGaussianHierarchy(base.manifest,'https://example.invalid/'),b=parseGaussianHierarchy(fit.manifest,'https://example.invalid/');
 for(const n of b.nodes.values()){
  expect(n.page.splatCount).toBe(a.nodes.get(n.id).page.splatCount);
  await decodeGaussianPage({data:fit.files.get(n.id+'.spz'),page:n.page});
  if(!n.children.length)expect(n.page.sha256).toBe(a.nodes.get(n.id).page.sha256);
 }
});
