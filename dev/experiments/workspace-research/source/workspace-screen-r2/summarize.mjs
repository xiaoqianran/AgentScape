import {readFile} from 'node:fs/promises';
const values=xs=>xs.filter(Number.isFinite).sort((a,b)=>a-b);
function stats(xs){const a=values(xs),q=p=>a[Math.ceil(p*a.length)-1];return [q(.5),q(.95),q(.99)].map(v=>Number.isFinite(v)?+v.toFixed(2):null);}
for(const path of process.argv.slice(2)){
 const j=JSON.parse(await readFile(path,'utf8')), rows=Object.entries(j.click).map(([arm,v])=>[arm,v.ms.p95,v.payload.p50]);
 const timings=Object.fromEntries(['png','jpeg'].map(c=>[c,Object.fromEntries(['fetchMs','networkBodyMs','decodeMs'].map(k=>[k,stats(j.viewerTiming.filter(x=>x.codec===c).map(x=>x[k]))]))]));
 const arms=j.performance.map(x=>{const cs=x.endCPU.reduce((n,p)=>{const old=x.startCPU.find(a=>a.id===p.id);return n+(old?Math.max(0,p.cpuTime-old.cpuTime):0)},0);
   const gpu=j.gpuSamples.filter(g=>g.t>=x.startTime&&g.t<=x.endTime);
   return {n:x.n,arm:x.arm,raf:x.ms.p95,capturesPerSec:+(x.captures*1000/(x.endTime-x.startTime)).toFixed(2),submit:x.submitFenceMs.p95,cap:x.captures,browserCPUcores:+(cs*1000/(x.endTime-x.startTime)).toFixed(3),deviceGPU:stats(gpu.map(z=>z.utilPct)),deviceMiB:stats(gpu.map(z=>z.deviceMiB))};
 });
 console.log(JSON.stringify({backend:j.adapter.renderer,clickP95AndPayload:rows,freshness:j.freshness?Object.fromEntries(Object.entries(j.freshness).map(([k,v])=>[k,stats(v.ms.samples)])):undefined,textROI:j.textROI,timings,arms,release:j.release,network:j.transfer.tcpSocketBytes,framePayload:j.transfer.pngJpegPayloadBytes,capture:stats(j.transfer.captureMs.samples),gpuPct:stats(j.gpuSamples.map(x=>x.utilPct)),gpuDeviceMiB:stats(j.gpuSamples.map(x=>x.deviceMiB))},null,2));
}
