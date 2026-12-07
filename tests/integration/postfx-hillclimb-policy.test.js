import {describe,expect,it} from 'vitest';
import {evaluateHillclimb} from '../../dev/experiments/world/postfx-hillclimb-policy.mjs';

const effects=['gtao','bloom','volumetric-clouds','shadowed-light-shafts','smaa'];
function fixture(){
 const report=[];
 for(let pair=1;pair<=5;pair++)for(const variant of pair%2?['A','B']:['B','A']){
  report.push({pair,variant,health:'ready',effects:[...effects],
   gpu:{samples:24,p50:variant==='A'?10:9,p95:variant==='A'?12:10.8},
   work:{drawCalls:53,triangles:55713,gtao:{samples:24,resolutionScale:.5,reconstruction:'bilateral'},cloud:{steps:20},shafts:{steps:32,status:'active'}}});
 }
 const metric={mae:0,max:0,over1:0,range:[0,255]};
 const motion={frames:8,reports:['B','A-repeat'].flatMap(pass=>Array.from({length:8},(_,frame)=>({pass,frame,pose:{x:frame,z:6,thin:1.4},rgb:{...metric},ao:{...metric,edges:100,edgeMae:0}})))};
 return {variant:'gtao-load',motion,adapter:{vendor:'nvidia',fallback:false},resolution:[3840,2160],pairs:5,frames:24,warmup:12,report,
 images:Array.from({length:3},()=>({difference:{mae:0,max:0,over1:0,range:[0,255]},baselineRepeat:{mae:0,max:0,over1:0}}))};
}
describe('hardware Hillclimb acceptance',()=>{
 it('accepts a stable ten percent gain at unchanged quality',()=>{
  expect(evaluateHillclimb(fixture())).toMatchObject({valid:true,accepted:true,quality:true,wins:5,pairedP50Percent:10});
 });
 it('rejects a visually identical but negligible improvement',()=>{
  const r=fixture();for(const row of r.report)if(row.variant==='B')row.gpu.p50=9.98;
  expect(evaluateHillclimb(r)).toMatchObject({valid:true,accepted:false,reason:'INSUFFICIENT_GAIN'});
 });
 it('rejects apparent gains with GPU validation errors or incomplete samples',()=>{
  const r=fixture();r.report[1].health='degraded';
  expect(evaluateHillclimb(r)).toMatchObject({valid:false,accepted:false});
  const s=fixture();s.report[1].gpu.samples=23;
  expect(evaluateHillclimb(s)).toMatchObject({valid:false,accepted:false});
 });
 it('rejects software adapters, non-alternating runs, changed geometry or effects',()=>{
  const r=fixture();r.adapter.fallback=true;expect(evaluateHillclimb(r).valid).toBe(false);
  const s=fixture();[s.report[0],s.report[1]]=[s.report[1],s.report[0]];expect(evaluateHillclimb(s).valid).toBe(false);
  const t=fixture();t.report[1].work.triangles--;expect(evaluateHillclimb(t).valid).toBe(false);
  const u=fixture();u.report[1].effects.pop();expect(evaluateHillclimb(u).valid).toBe(false);
 });
 it('rejects image degradation, blank readback and non-repeatable baseline',()=>{
  const r=fixture();r.images[0].difference.max=2;
  expect(evaluateHillclimb(r)).toMatchObject({valid:true,accepted:false,reason:'IMAGE_REGRESSION'});
  const s=fixture();s.images[1].difference.range=[1,1];expect(evaluateHillclimb(s).accepted).toBe(false);
  const t=fixture();t.images[2].baselineRepeat.max=1;expect(evaluateHillclimb(t).accepted).toBe(false);
 });
 it('rejects a gain with P95 regression',()=>{
  const r=fixture();for(const row of r.report)if(row.variant==='B')row.gpu.p95=13;
  expect(evaluateHillclimb(r)).toMatchObject({valid:true,accepted:false,reason:'INSUFFICIENT_GAIN'});
 });
});

it('counts the declared guide pass in performance without allowing hidden workload changes',()=>{
 const r=fixture();r.variant='gtao-guide';
 for(const row of r.report)if(row.variant==='B'){row.guide={width:1920,height:1080};row.work.drawCalls++;row.work.triangles++;}
 expect(evaluateHillclimb(r)).toMatchObject({valid:true,accepted:true});
 r.report[1].guide.width--;expect(evaluateHillclimb(r).valid).toBe(false);
});
it('rejects missing or mismatched dynamic frames instead of relying on a self-reported quality flag',()=>{
 const r=fixture();r.motion.reports.pop();expect(evaluateHillclimb(r)).toMatchObject({valid:false,reason:'INVALID_MOTION_PROTOCOL'});
 const s=fixture();s.motion.reports[8].pose.x+=1;expect(evaluateHillclimb(s).valid).toBe(false);
});
it('rejects temporal RGB or AO regressions and nonrepeatable motion baselines',()=>{
 const r=fixture();r.motion.reports[0].ao.max=2;expect(evaluateHillclimb(r)).toMatchObject({valid:true,accepted:false,reason:'IMAGE_REGRESSION'});
 const s=fixture();s.motion.reports[8].rgb.max=1;expect(evaluateHillclimb(s).accepted).toBe(false);
 const t=fixture();t.motion.reports[0].ao.edges=0;expect(evaluateHillclimb(t).valid).toBe(false);
});
