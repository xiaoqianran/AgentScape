import {it,expect} from 'vitest';
import {parseGaussianHierarchy,selectGaussianHierarchyCut} from '../../modules/rendering/GaussianHierarchyCut.js';
import {selectMeasuredGaussianCut} from '../../modules/rendering/GaussianOpticalProfile.js';
const h='a'.repeat(64),ref='b'.repeat(64);
const node=(id,count,error,children=[])=>({id,bounds:{min:[-1,-1,-1],max:[1,1,1]},geometricError:error,page:{url:id+'.spz',splatCount:count,encodedBytes:10,sha256:h},children});
const roots=[node('root',2,2,[node('a',4,0),node('b',4,0)])],cut=(pages,count,mae,ssim)=>({pages:pages.map(id=>({id,sha256:h})),count,mae,ssim,fullMAE:.1});
const raw=()=>({schema:'agentscape.gaussian-pages',schemaVersion:2,shDegree:0,roots:structuredClone(roots),opticalProfile:{schema:'agentscape.gaussian-optical.v1',sourceHash:h,aggregation:'moments',width:640,height:360,views:[{id:'front',position:[0,0,10],target:[0,0,0],up:[0,1,0],fov:55,near:.1,far:100,referenceHash:ref,cuts:[cut(['root'],2,20,.8),cut(['a','b'],8,0,1)]}]}});
const pose={position:[0,0,10],direction:[0,0,-1],up:[0,1,0],fov:55,near:.1,far:100,width:640,height:360,zoom:1};
it('selects only complete measured cuts, respects quality and budget, and refuses extrapolation',()=>{
 const m=parseGaussianHierarchy(raw(),'https://example.invalid/');
 expect(selectMeasuredGaussianCut(m.opticalProfile,pose,{capacity:8})).toMatchObject({status:'measured-match',count:8});
 expect(selectMeasuredGaussianCut(m.opticalProfile,pose,{capacity:2})).toMatchObject({status:'measured-budget-or-quality-limited'});
 expect(selectMeasuredGaussianCut(m.opticalProfile,pose,{capacity:8,maxMAE:30,minSSIM:.7})).toMatchObject({count:2});
 for(const p of [{...pose,position:[0,0,10.1]},{...pose,up:[1,0,0]},{...pose,fov:60}])expect(selectMeasuredGaussianCut(m.opticalProfile,p,{capacity:8}).status).toBe('unmeasured-view');
 expect(selectMeasuredGaussianCut(m.opticalProfile,{...pose,width:320},{capacity:8}).status).toBe('unmeasured-projection');
});
it('rejects stale page hashes, invalid coverage and parent/child double counting',()=>{
 const a=raw();a.opticalProfile.views[0].cuts[0].pages[0].sha256=ref;expect(()=>parseGaussianHierarchy(a,'https://example.invalid/')).toThrow('GAUSSIAN_OPTICAL_PAGE_MISMATCH');
 const b=raw();b.opticalProfile.views[0].cuts[1]=cut(['a'],4,0,1);expect(()=>parseGaussianHierarchy(b,'https://example.invalid/')).toThrow('GAUSSIAN_OPTICAL_COVERAGE_INVALID');
 const c=raw();c.opticalProfile.views[0].cuts[1]=cut(['root','a','b'],10,0,1);expect(()=>parseGaussianHierarchy(c,'https://example.invalid/')).toThrow('GAUSSIAN_OPTICAL_COVERAGE_INVALID');
});
it('retains a previously refined cut inside the hysteresis interval and never drops coverage',()=>{
 const m=parseGaussianHierarchy(raw(),'https://example.invalid/'),near=selectGaussianHierarchyCut(m.roots,[0,0,9],{projectionScale:20,pixelError:4,capacity:8});
 expect(near.count).toBe(8);
 const far=selectGaussianHierarchyCut(m.roots,[0,0,12],{projectionScale:20,pixelError:4,capacity:8});
 expect(far.count).toBe(2);
 const kept=selectGaussianHierarchyCut(m.roots,[0,0,12],{projectionScale:20,pixelError:4,capacity:8,previous:near.target,ancestors:m.nodes,hysteresisRatio:.2});
 expect(kept.count).toBe(8);
 expect(selectGaussianHierarchyCut(m.roots,[0,0,12],{projectionScale:20,pixelError:4,capacity:2,previous:near.target,ancestors:m.nodes,hysteresisRatio:.2}).count).toBe(2);
});

it('can prioritize more affordable refinements without weakening coverage or changing default ordering',()=>{
 const a=node('a',2,4,[node('a1',10,0)]),b=node('b',2,3,[node('b1',4,0)]);
 const m=parseGaussianHierarchy({schema:'agentscape.gaussian-pages',schemaVersion:2,shDegree:0,roots:[a,b]},'https://example.invalid/');
 const opts={projectionScale:20,pixelError:1,capacity:12};
 expect([...selectGaussianHierarchyCut(m.roots,[0,0,10],opts).target.keys()].sort()).toEqual(['a1','b']);
 expect([...selectGaussianHierarchyCut(m.roots,[0,0,10],{...opts,budgetPriority:'cost-aware'}).target.keys()].sort()).toEqual(['a','b1']);
});
