import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';

const requireCondition=(value,code)=>{if(!value)throw Error(code);};
const metricValid=x=>Number.isFinite(x)&&x>=0;
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);

// Conservative *offline* acceptance: identical source, leaf bytes,
// view/cut budget and reference mask; no regression on any tested view.
// The union error is compared as total absolute error, not as a mean
// with a candidate-dependent denominator. This is not a global bound.
export function compareGaussianOpticalReports(baseline,candidate){
 for(const r of [baseline,candidate]){
   requireCondition(digest(r?.sourceHash)&&digest(r?.leafHash)&&digest(r?.cutHash)&&Array.isArray(r?.result?.samples)&&r.result.samples.length>0,'GAUSSIAN_OPTICAL_REPORT_INVALID');
   requireCondition(r.result.info?.backend==='webgpu'&&!r.result.info.fallback&&Array.isArray(r.result.errors)&&!r.result.errors.length&&r.result.retryVerified===true,'GAUSSIAN_OPTICAL_REPORT_UNVERIFIED');
   requireCondition(r.result.closed?.decoded===0&&r.result.closed?.encoded===0&&r.result.closed?.storage===0,'GAUSSIAN_OPTICAL_REPORT_RESOURCE_ERROR');
 }
 requireCondition(baseline.aggregation==='moments'&&['adaptive','radiance','pairwise','radiance-mid'].includes(candidate.aggregation),'GAUSSIAN_OPTICAL_REPORT_MODE');
 for(const key of ['sourceHash','leafHash','cutHash','fixture'])requireCondition(baseline[key]===candidate[key],'GAUSSIAN_OPTICAL_REPORT_MISMATCH_'+key);
 requireCondition(JSON.stringify(baseline.camera)===JSON.stringify(candidate.camera)&&baseline.result.shDegree===candidate.result.shDegree&&baseline.result.samples.length===candidate.result.samples.length,'GAUSSIAN_OPTICAL_VIEW_MISMATCH');
 const views=[];
 for(let i=0;i<baseline.result.samples.length;i++){
   const a=baseline.result.samples[i],b=candidate.result.samples[i],ar=a.optical?.referenceForeground,br=b.optical?.referenceForeground;
   requireCondition(a.z===b.z&&a.count===b.count&&JSON.stringify(a.levels)===JSON.stringify(b.levels)&&a.max===0&&b.max===0,'GAUSSIAN_OPTICAL_CUT_MISMATCH');
   requireCondition(ar?.pixels>0&&ar.pixels===br?.pixels&&[ar.mae,br.mae,a.optical.mae,b.optical.mae,a.optical.foregroundPixels,b.optical.foregroundPixels].every(metricValid)&&a.optical.foregroundPixels>=ar.pixels&&b.optical.foregroundPixels>=br.pixels,'GAUSSIAN_OPTICAL_METRIC_INVALID');
   const outsideAwareA=a.optical.mae*a.optical.foregroundPixels/ar.pixels,outsideAwareB=b.optical.mae*b.optical.foregroundPixels/br.pixels;
   // Tiny tolerance for floating-point arithmetic, not a visual allowance.
   const accepted=br.mae<=ar.mae+1e-9&&outsideAwareB<=outsideAwareA+1e-9;
   views.push({z:a.z,count:a.count,referencePixels:ar.pixels,baselineMAE:ar.mae,candidateMAE:br.mae,
     baselineUnionError:outsideAwareA,candidateUnionError:outsideAwareB,accepted});
 }
 const improved=views.some(v=>v.candidateMAE<v.baselineMAE-1e-9||v.candidateUnionError<v.baselineUnionError-1e-9);
 const accepted=views.every(v=>v.accepted)&&improved;
 return {sourceHash:baseline.sourceHash,fixture:baseline.fixture,selected:accepted?candidate.aggregation:'moments',accepted,
   reason:accepted?'all-tested-views-nonregressing':improved?'regression-in-tested-view':'no-measured-improvement',views,
   scope:'offline-tested-views-only'};
}

async function main(){
 const [a,b]=process.argv.slice(2);
 if(!a||!b)throw Error('Usage: node dev/gaussian-optical-gate.mjs moments-report.json adaptive-report.json');
 console.log(JSON.stringify(compareGaussianOpticalReports(JSON.parse(await readFile(a,'utf8')),JSON.parse(await readFile(b,'utf8'))),null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
