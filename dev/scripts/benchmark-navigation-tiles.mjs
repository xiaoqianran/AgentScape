import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {cpus} from 'node:os';
import * as THREE from 'three';
import {RecastNavigationBackend} from '../../modules/navigation/RecastNavigationBackend.js';
import {summarizeDurations} from './benchmark-samples.mjs';

const settings={agentRadius:.3,agentHeight:1.7,maxClimb:.3,maxSlope:45};
const fixture={width:96,segments:128,wall:[.8,2,8],samples:12};
const plane=new THREE.PlaneGeometry(fixture.width,fixture.width,fixture.segments,fixture.segments);
plane.rotateX(-Math.PI/2);
const ground={positions:Float32Array.from(plane.attributes.position.array),indices:Uint32Array.from(plane.index.array)};
plane.dispose();
const box=new THREE.BoxGeometry(...fixture.wall);
const wallBase=Float32Array.from(box.attributes.position.array),wallIndices=Uint32Array.from(box.index.array);
box.dispose();
function geometry(z){
  const positions=wallBase.slice();
  for(let i=0;i<positions.length;i+=3){positions[i+1]+=1;positions[i+2]+=z;}
  return [ground,{positions,indices:wallIndices}];
}
const variants={legacy:new RecastNavigationBackend({incrementalMinTiles:Infinity}),incremental:new RecastNavigationBackend()};
const result={legacy:{initial:[],updates:[],unchanged:[],metrics:[]},incremental:{initial:[],updates:[],unchanged:[],metrics:[]}};
function path(backend){
  const end={x:36,y:0,z:0};
  const route=backend.queryPath([-36,0,0],[36,0,0],{halfExtents:[.75,1.7,.75]});
  assert(route.computed.success);
  const points=route.computed.path,last=points.at(-1);
  assert(Math.hypot(last.x-end.x,last.z-end.z)<.3);
  return points.slice(1).reduce((n,v,i)=>n+Math.hypot(v.x-points[i].x,v.y-points[i].y,v.z-points[i].z),0);
}
async function build(name,inputs,kind){
  const backend=variants[name],t=performance.now(),built=await backend.build(inputs,settings),ms=performance.now()-t;
  assert.equal(built.success,true,JSON.stringify(built));
  result[name][kind].push(ms);
  if(kind==='updates')result[name].metrics.push(built.metrics);
  return path(backend);
}
try{
  for(const name of Object.keys(variants)){
    await build(name,geometry(0),'initial');
    variants[name].clear();
  }
  for(let i=0;i<fixture.samples;i++){
    for(const name of i%2?['incremental','legacy']:['legacy','incremental']){
      variants[name].clear();
      await build(name,geometry(0),'initial');
      const moved=await build(name,geometry(12),'updates');
      const unchanged=await build(name,geometry(12),'unchanged');
      assert(Math.abs(moved-72)<.2&&Math.abs(unchanged-moved)<.001);
    }
  }
}finally{for(const backend of Object.values(variants))backend.dispose();}
const round=n=>Number(n.toFixed(3));
const stats=values=>({samples:values.length,...Object.fromEntries(Object.entries(summarizeDurations(values)).map(([k,v])=>[k,round(v)]))});
const output={schema:'agentscape.incremental-navigation-cpu',version:1,generatedAt:new Date().toISOString(),
  scope:'CPU wall-clock build including input merge, triangle binning, rasterization, Detour assembly and cooperative yields. No GPU or browser worker timing.',
  source:{head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirty:Boolean(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim())},
  environment:{node:process.version,cpu:cpus()[0]?.model,platform:process.platform},
  fixture:{...fixture,triangles:ground.indices.length/3+wallIndices.length/3},
  results:Object.fromEntries(Object.entries(result).map(([name,measure])=>[name,{
    initialMs:stats(measure.initial.slice(1)),movedWallMs:stats(measure.updates),unchangedMs:stats(measure.unchanged),
    ...(name==='incremental'?{tileCounts:measure.metrics.map(({totalTiles,rasterizedTiles,reusedTiles})=>({totalTiles,rasterizedTiles,reusedTiles})),
      rasterMs:stats(measure.metrics.map(m=>m.rasterMs)),assemblyMs:stats(measure.metrics.map(m=>m.assemblyMs))}:{})
  }]))};
if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify(output,null,2));
