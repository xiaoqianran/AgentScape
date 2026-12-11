import {it,expect} from 'vitest';
import {SpzWriter} from '@sparkjsdev/spark';
import {buildGaussianHierarchy} from '../../dev/build-gaussian-hierarchy.mjs';
import {parseGaussianHierarchy,selectGaussianHierarchyCut} from '../../modules/rendering/GaussianHierarchyCut.js';
import {decodeGaussianPage} from '../../modules/rendering/GaussianPageManifest.js';
it('builds real SPZ octree pages, selects complete frontiers and preserves leaf splats',async()=>{
 const writer=new SpzWriter({numSplats:64,shDegree:0});
 for(let i=0;i<64;i++){
  writer.setCenter(i,1+(i%8)*2.1,1+(Math.floor(i/8)%4)*2.1,1+Math.floor(i/32)*2.1);
  writer.setAlpha(i,.8);writer.setRgb(i,.5,.4,.3);writer.setScale(i,.1,.1,.1);writer.setQuat(i,0,0,0,1);
 }
 const result=await buildGaussianHierarchy(await writer.finalize(),{cellSize:4,levels:3,stride:4});
 const m=parseGaussianHierarchy(result.manifest,'https://example.com/manifest.json');
 expect(m.sourceCount).toBe(64);expect(m.maxDepth).toBe(2);
 const far=selectGaussianHierarchyCut(m.roots,[0,0,10000],{projectionScale:500,pixelError:4,capacity:64});
 expect(far.target.size).toBe(m.roots.length);
 const near=selectGaussianHierarchyCut(m.roots,[8,4,2],{projectionScale:500,pixelError:.01,capacity:64});
 expect(near.count).toBe(64);expect(near.maxProjectedError).toBe(0);
 expect([...near.target.values()].every(n=>!n.children.length)).toBe(true);
 const budget=selectGaussianHierarchyCut(m.roots,[8,4,2],{projectionScale:500,pixelError:.01,capacity:20});
 expect(budget.count).toBeLessThanOrEqual(20);expect(budget.limited).toBeGreaterThan(0);
 function covered(n){if(budget.target.has(n.id))return true;return n.children.length>0&&n.children.every(covered);}
 expect(m.roots.every(covered)).toBe(true);
 for(const node of m.nodes.values()){
  const page=await decodeGaussianPage({data:result.files.get(node.id+'.spz'),page:node.page});
  expect(page.position.length/4).toBe(node.page.splatCount);
 }
 const bad=structuredClone(result.manifest);bad.roots[0].children[0].bounds.max[0]=1e6;
 expect(()=>parseGaussianHierarchy(bad,'https://example.com/')).toThrow('GAUSSIAN_HIERARCHY_NESTING');
});
