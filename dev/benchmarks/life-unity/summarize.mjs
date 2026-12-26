// Summarize native frame samples. A zero frame timing is an unavailable timing.
import {readFileSync} from 'node:fs';
function stats(values){
  if(!values.length)return {n:0};
  const a=values.sort((x,y)=>x-y);
  const percentile=p=>{
    const i=(a.length-1)*p,j=Math.floor(i);
    return +(a[j]+(a[Math.min(j+1,a.length-1)]-a[j])*(i-j)).toFixed(4);
  };
  return {n:a.length,p50:percentile(.5),p95:percentile(.95),p99:percentile(.99),mean:a.reduce((x,y)=>x+y,0)/a.length,min:a[0],max:a.at(-1)};
}
const {frames,...report}=JSON.parse(readFileSync(process.argv[2],'utf8'));
report.n=frames.length;
report.fps=frames.length/report.elapsedSec;
for(const key of ['frameMs','cpuFrameMs','cpuMainMs','cpuRenderMs','gpuMs','drawCalls','triangles'])
  report[key]=stats(frames.map(f=>f[key]).filter(x=>Number.isFinite(x)&&x>=0&&(!key.endsWith('Ms')||x>0)));
console.log(JSON.stringify(report,null,2));
