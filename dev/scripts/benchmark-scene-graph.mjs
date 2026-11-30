import { summarizeDurations } from './benchmark-samples.mjs';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import * as THREE from 'three';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';
import { SpatialSystem } from '../../modules/world/runtime/systems/SpatialSystem.js';
import { SceneGraph } from '../../modules/world/runtime/graph/SceneGraph.js';

// CPU-only sparse-world microbenchmark. This measures relation derivation,
// not MCP transport, browser frame time, physics or GPU rendering.
const counts=[100,300,600];
const runs=20;
const results=[];
for(const count of counts){
  const store=new ObjectStore();
  const geometry=new THREE.BoxGeometry(1,1,1);
  const material=new THREE.MeshBasicMaterial();
  for(let index=0;index<count;index++){
    const object=new THREE.Mesh(geometry,material);
    object.position.set((index%40)*8,0.5,Math.floor(index/40)*8);
    const id='box_'+index;
    store.add(id,{id,assetId:'box',object,manifest:{actions:[],surfaces:[],receptacles:[]}});
  }
  const spatial=new SpatialSystem({store});
  const original=spatial.containmentGeometry.bind(spatial);
  let exactContainmentCalls=0;
  spatial.containmentGeometry=(...args)=>{
    exactContainmentCalls++;
    return original(...args);
  };
  const graph=new SceneGraph({store,spatial});
  const samples=[];
  for(let i=0;i<runs+1;i++){
    graph.invalidate();
    const start=performance.now();
    graph.update();
    const elapsed=performance.now()-start;
    if(i>0)samples.push(elapsed);
  }
  const timings = summarizeDurations(samples);
  results.push({
    objects:count,
    testedPairs:count*(count-1)/2,
    theoreticalExactContainmentCallsWithoutBroadPhase:count*(count-1),
    actualExactContainmentCalls:exactContainmentCalls,
    relations:graph.list().length,
    rebuildMs:{median:Number([...samples].sort((a,b)=>a-b)[Math.floor(samples.length/2)].toFixed(2)),
      p50:Number(timings.p50.toFixed(2)),
      p95:Number(timings.p95.toFixed(2)),
      p99:Number(timings.p99.toFixed(2)),
      max:Number(timings.max.toFixed(2))}
  });
  geometry.dispose();
  material.dispose();
}
const report={scope:'CPU-only sparse SceneGraph; excludes MCP, WebGL/WebGPU, physics and navmesh',
  hardwareDependent:true,environment:{node:process.version,cpu:cpus()[0]?.model,platform:process.platform,arch:process.arch},runsPerSize:runs,results};
console.log(JSON.stringify(report,null,2));
const baselinePath=process.argv[2];
if (baselinePath) {
  const reference=JSON.parse(readFileSync(baselinePath,'utf8').replace(/^\uFEFF/,''));
  if (JSON.stringify(reference.environment)!==JSON.stringify(report.environment) || reference.runsPerSize!==runs) throw new Error('Incompatible performance baseline');
  for (const row of results) {
    const prior=reference.results.find(sample=>sample.objects===row.objects);
    if (!Number.isFinite(prior?.rebuildMs?.max) || row.rebuildMs.p95>prior.rebuildMs.max) throw new Error('SceneGraph P95 exceeded measured reference range: '+row.objects);
  }
}
