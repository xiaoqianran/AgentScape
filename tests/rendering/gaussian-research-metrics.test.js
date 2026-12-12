import {it,expect} from 'vitest';
import {referenceRegion,measureGaussianImage,compareResearchCandidates} from '../../dev/gaussian-research-metrics.mjs';
it('uses the same fixed reference crop, measures leakage, and reports perfect identity',()=>{
 const a=new Uint8ClampedArray(16*16*4);for(let i=0;i<a.length;i+=4)a.set([16,16,16,255],i);
 a.set([200,80,40,255],(8*16+8)*4);
 const r=referenceRegion(a,16,16,{padding:1});
 expect(r.box).toEqual([7,7,10,10]);expect(r.pixels).toBe(1);
 const same=measureGaussianImage(a,a,16,16,r);expect(same.crop.ssim).toBeCloseTo(1,12);expect(same.full.mae).toBe(0);
 const b=a.slice();b.set([255,255,255,255],0);
 const m=measureGaussianImage(a,b,16,16,r);
 expect(m.foreground.mae).toBe(0);expect(m.crop.mae).toBe(0);expect(m.full.sumAbs).toBe(717);
});
it('rejects any held-out regression and selects smallest measured acceptable frontier',()=>{
 const view=(id,split)=>({id,split}),views=[view('a','fit'),view('b','holdout')],hash='a'.repeat(64);
 const row=(viewId,level,count,mae,ssim)=>({viewId,level,count,referenceHash:hash,metrics:{foreground:{pixels:100,mae},crop:{box:[0,0,10,10],mae,ssim},full:{sumAbs:mae*300}}});
 const base=[row('a',0,32,15,.9),row('b',0,32,20,.8),row('a',1,64,0,1),row('b',1,64,0,1)];
 const variant=rows=>({leafHash:hash,cutHash:hash,released:true,rows});
 const report={schema:'agentscape.gs-research.v1',backend:{backend:'webgpu',fallback:false},errors:[],sourceHash:hash,views,variants:{moments:variant(base),
    radiance:variant([row('a',0,32,8,.95),row('b',0,32,21,.79),...base.slice(2)])}};
 expect(compareResearchCandidates(report).selected).toBe('moments');
 report.variants.radiance.rows[1]=row('b',0,32,10,.96);
 const result=compareResearchCandidates(report);expect(result.selected).toBe('radiance');expect(result.policy.views.every(v=>v.count===32&&v.meetsThreshold)).toBe(true);
 report.variants.radiance.rows[1].referenceHash='b'.repeat(64);
 expect(()=>compareResearchCandidates(report)).toThrow('GS_RESEARCH_CUT_MISMATCH');
});
