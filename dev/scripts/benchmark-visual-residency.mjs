import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {cpus} from 'node:os';
import {performance} from 'node:perf_hooks';
import * as THREE from 'three';
import {createAlienFrontier} from '../../modules/world/content/alienFrontier.js';

const fixture={seed:73,chunks:8,chunkSize:12,segments:8,scatter:36};
const round=n=>Number(n.toFixed(3));
const stats=values=>{
  const sorted=[...values].sort((a,b)=>a-b);
  const q=p=>round(sorted[Math.max(0,Math.ceil(sorted.length*p)-1)]);
  return {samples:sorted.length,p50:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
};
const camera=new THREE.PerspectiveCamera(45,16/9,.1,192);
const positions=[];
for(let i=0;i<120;i++){const angle=i*Math.PI*2/120;positions.push([Math.cos(angle)*40,8,Math.sin(angle)*40]);}
positions.push(...Array.from({length:24},(_,i)=>i%2===0?[42,8,42]:[-42,8,-42]));
positions.push(...Array.from({length:8},()=>[0,8,0]));
function run(streaming){
  const creation=[],updates=[],disposal=[],initialInstances=[],initialBytes=[];
  let peakResident=0,peakBytes=0,peakLogical=0,totalLoaded=0,totalEvicted=0,steady;
  for(let run=0;run<21;run++){
    let t=performance.now();
    const world=createAlienFrontier({...fixture,streaming});
    if(run>0)creation.push(performance.now()-t);
    const count=()=>world.lods.reduce((n,l)=>n+(l.levels[0]?.object.count||0),0);
    initialInstances.push(count());initialBytes.push(world.visualPartition.status().reservedBytes);
    try{
      world.root.updateMatrixWorld(true);
      for(const pos of positions){
        camera.position.set(...pos);camera.updateMatrixWorld();
        t=performance.now();
        // Eager comparison represents the former default: all chunks stay allocated.
        const status=streaming?world.updateVisualResidency(camera):world.visualPartition.status();
        for(const lod of world.lods){lod.updateWorldMatrix(true,false);lod.update(camera);}
        if(run>0)updates.push(performance.now()-t);
        peakResident=Math.max(peakResident,status.resident);peakBytes=Math.max(peakBytes,status.reservedBytes);
        peakLogical=Math.max(peakLogical,count());
        assert(status.resident<=status.maxChunks&&status.reservedBytes<=status.maxBytes);
      }
      steady=world.visualPartition.status();
      assert(steady.ready);
      totalLoaded+=steady.loaded;totalEvicted+=steady.evicted;
    }finally{
      t=performance.now();world.dispose();
      if(run>0)disposal.push(performance.now()-t);
      assert.equal(world.visualPartition.status().reservedBytes,0);
      assert.equal(world.root.children.length,0);
    }
  }
  return {initialInstances:Math.max(...initialInstances),initialReservedBytes:Math.max(...initialBytes),
    peakResident,peakLogicalInstances:peakLogical,peakReservedBytes:peakBytes,
    warmCreationMs:stats(creation),cpuCameraUpdateMs:stats(updates),disposalMs:stats(disposal),
    settledResident:steady.resident,loadedPerRun:totalLoaded/21,evictedPerRun:totalEvicted/21,
    closedWorlds:21};
}
const eager=run(false),streamed=run(true);
const report={schema:'agentscape.visual-residency-cpu-comparison',version:1,generatedAt:new Date().toISOString(),
  scope:'CPU-only procedural decoration residency; buffer payload estimate counts CPU and nominal GPU copies of instance matrices, not actual VRAM, shared assets or allocator overhead. No rendering or remote fetch is measured.',
  source:{head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirty:Boolean(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim())},
  environment:{node:process.version,cpu:cpus()[0]?.model,platform:process.platform},
  fixture,pathSamples:positions.length,eager,streamed};
assert(streamed.peakResident<eager.peakResident);
assert(streamed.peakReservedBytes<eager.peakReservedBytes);
if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
