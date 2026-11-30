import * as THREE from 'three';
import {performance} from 'node:perf_hooks';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {SpatialSystem} from '../../modules/world/runtime/systems/SpatialSystem.js';
import {WorldPerception} from '../../modules/world/runtime/WorldPerception.js';
import os from 'node:os';
const store=new ObjectStore(),geometry=new THREE.BoxGeometry(.4,.4,.4),material=new THREE.MeshBasicMaterial(),positions=new Map();
function add(id,type,p){
  const object=new THREE.Mesh(geometry,material);object.position.fromArray(p);
  store.add(id,{id,assetId:type,manifest:{type,actions:[]},object,state:{},active:true});
  positions.set(id,p);
}
const ids=Array.from({length:16},(_,i)=>'agent_'+i);
ids.forEach((id,i)=>add(id,'agent',[(i%4)*20,0,Math.floor(i/4)*20]));
for(let i=0;i<2000;i++)add('prop_'+i,'prop',[(i%50)*2-10,1.2,Math.floor(i/50)*2-10]);
const spatial=new SpatialSystem({store}),physics={getPosition:id=>positions.get(id),getRotation:()=>[0,0,0,1],raycast:()=>null};
const perception=new WorldPerception({store,spatial,physics}),options={radius:8,horizontalFov:360,maxResults:16};
const separate=()=>ids.map(id=>perception.observe(id,options));
const batch=()=>perception.observeMany(ids,options).observations;
if(JSON.stringify(separate())!==JSON.stringify(batch()))throw new Error('Perception results diverged');
for(let i=0;i<5;i++){separate();batch();}
const samples={separate:[],batch:[]};
for(let i=0;i<15;i++)for(const name of i%2?['batch','separate']:['separate','batch']){
  const start=performance.now();(name==='batch'?batch:separate)();samples[name].push(performance.now()-start);
}
function stats(values){const sorted=[...values].sort((a,b)=>a-b),r=n=>Number(n.toFixed(3));return {p50:r(sorted[Math.floor(sorted.length/2)]),p95:r(sorted[Math.ceil(sorted.length*.95)-1]),samples:values.map(r)};}
console.log(JSON.stringify({schema:'agentscape.perception-benchmark.v1',cpu:os.cpus()[0].model,node:process.version,objects:store.size,actors:ids.length,options,warmup:5,rounds:15,raycast:'stub-no-hit (CPU bounds and selection benchmark only)',separate:stats(samples.separate),batch:stats(samples.batch)},null,2));
geometry.dispose();material.dispose();
