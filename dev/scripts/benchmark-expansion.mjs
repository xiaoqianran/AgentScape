import {writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {cpus,totalmem} from 'node:os';
import {performance} from 'node:perf_hooks';
import * as THREE from 'three';
import {Document,WebIO} from '@gltf-transform/core';
import {createAlienFrontier} from '../../modules/world/content/alienFrontier.js';
import {AssetCompiler} from '../../modules/asset/production/compiler/AssetCompiler.js';
import {NavigationSystem} from '../../modules/world/runtime/systems/NavigationSystem.js';
import {RecastNavigationBackend} from '../../modules/navigation/RecastNavigationBackend.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';

const elapsed=started=>performance.now()-started;
const rounded=n=>Number(n.toFixed(3));
function stats(values){
  const sorted=[...values].sort((a,b)=>a-b);
  const q=p=>rounded(sorted[Math.max(0,Math.ceil(sorted.length*p)-1)]);
  return {samples:sorted.length,p50:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
}
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
// Keep the historical eager fixture comparable; streaming has a separate benchmark.
const fixture={seed:73,chunks:8,chunkSize:12,segments:8,scatter:36,streaming:false};
const creation=[],disposal=[],updates=[];
let geometry, coldCreationMs;
for(let run=0;run<=20;run++){
  const t=performance.now(),world=createAlienFrontier(fixture);
  const createMs=elapsed(t);
  if(run===0)coldCreationMs=rounded(createMs);else creation.push(createMs);
  world.root.updateMatrixWorld(true);
  const camera=new THREE.PerspectiveCamera(45,16/9,.05,192);
  const visible=[];
  world.applyTimelineEnvironment({weather:'snow',daylight:.5,wind:[2,0,-1],precipitation:.8},0);
  for(let i=0;i<24;i++){
    const angle=i*Math.PI/12;
    camera.position.set(Math.sin(angle)*32,9,Math.cos(angle)*32);camera.updateMatrixWorld();
    const started=performance.now();
    for(const lod of world.lods)lod.update(camera);
    world.step(1/60,{tick:i+1});
    if(run>0)updates.push(elapsed(started));
    visible.push(world.lods.reduce((sum,lod)=>sum+lod.levels.filter(level=>level.object.visible).reduce((n,level)=>n+(level.object.count||0),0),0));
  }
  geometry={chunks:fixture.chunks**2,colliderTriangles:world.colliders[0].indices.length/3,decorativeLodGroups:world.lods.length,
    logicalScatterInstances:world.lods.reduce((n,l)=>n+l.levels[0].object.count,0),
    enabledScatterInstances:{min:Math.min(...visible),max:Math.max(...visible)}};
  const end=performance.now();world.dispose();
  if(world.root.children.length)throw new Error('WORLD_DISPOSAL_INCOMPLETE');
  if(run>0)disposal.push(elapsed(end));
}

const world=createAlienFrontier(fixture);
const navigation=new NavigationSystem({store:new ObjectStore(),nativeEnvironmentColliders:world.navigationColliders,backend:new RecastNavigationBackend()});
let navigationReport;
try{
  const a=[-36,world.terrain.heightAt(-36,0),0],b=[36,world.terrain.heightAt(36,0),0];
  const start=performance.now(),route=await navigation.findPath(a,b),coldMs=elapsed(start);
  if(!route.reachable)throw new Error('NAVIGATION_UNREACHABLE');
  const warm=[];
  for(let i=0;i<20;i++){
    const t=performance.now(),next=await navigation.findPath(a,b);
    if(!next.reachable)throw new Error('NAVIGATION_WARM_UNREACHABLE');
    warm.push(elapsed(t));
  }
  navigationReport={coldBuildAndQueryMs:rounded(coldMs),warmQueryMs:stats(warm),distanceM:route.cost,points:route.path.length};
}finally{navigation.dispose();world.dispose();}

const doc=new Document(),buffer=doc.createBuffer(),scene=doc.createScene('grid');
doc.getRoot().setDefaultScene(scene);
const plane=new THREE.PlaneGeometry(10,10,64,64);
const accessor=(type,array)=>doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
const primitive=doc.createPrimitive()
  .setAttribute('POSITION',accessor('VEC3',plane.attributes.position.array))
  .setAttribute('NORMAL',accessor('VEC3',plane.attributes.normal.array))
  .setAttribute('TEXCOORD_0',accessor('VEC2',plane.attributes.uv.array))
  .setIndices(accessor('SCALAR',plane.index.array));
scene.addChild(doc.createNode('terrain-grid').setMesh(doc.createMesh().addPrimitive(primitive)));plane.dispose();
const bytes=await new WebIO().writeBinary(doc);
const compiler=new AssetCompiler();
const lodTimes=[];
let lodReport;
for(let i=0;i<=10;i++){
  const t=performance.now(),result=await compiler.compileVisualLods({bytes});
  const ms=elapsed(t);if(i>0)lodTimes.push(ms);
  lodReport={originalTriangles:result.sourceTriangles,originalBytes:bytes.byteLength,
    levels:result.levels.map(({bytes:_bytes,...level})=>level)};
}
const report={schema:'agentscape.expansion-cpu-baseline',version:1,generatedAt:new Date().toISOString(),
  scope:'CPU-only terrain construction, LOD selection + precipitation updates, resource teardown, Recast navigation, synthetic GLB simplification. Excludes browser frames, GPU memory and real-world GLB visual quality.',
  source:{head:git('rev-parse','HEAD'),dirty:Boolean(git('status','--porcelain'))},
  environment:{node:process.version,platform:process.platform,arch:process.arch,cpu:cpus()[0]?.model,memoryBytes:totalmem()},
  fixture,geometry,terrain:{coldCreationMs,warmCreationMs:stats(creation),cpuUpdateMs:stats(updates),disposalMs:stats(disposal),closedWorlds:21},
  navigation:navigationReport,asset:{...lodReport,warmCompilationMs:stats(lodTimes)}};
if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
