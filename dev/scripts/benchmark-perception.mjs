import * as THREE from 'three';
import {performance} from 'node:perf_hooks';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {SpatialSystem} from '../../modules/world/runtime/systems/SpatialSystem.js';
import {WorldPerception,MAX_PERCEPTION_BATCH_ACTORS} from '../../modules/world/runtime/WorldPerception.js';
import os from 'node:os';
const store=new ObjectStore(),geometry=new THREE.BoxGeometry(.4,.4,.4),material=new THREE.MeshBasicMaterial(),positions=new Map();
function add(id,type,p){
  const object=new THREE.Mesh(geometry,material);object.position.fromArray(p);
  store.add(id,{id,assetId:type,manifest:{type,actions:[]},object,state:{},active:true});
  positions.set(id,p);
}
const actors=Number(process.argv[2] ?? 16);
if(!Number.isSafeInteger(actors)||actors<1||actors>1000)throw new RangeError('Expected 1 to 1000 perception observers');
const ids=Array.from({length:actors},(_,i)=>'agent_'+i);
const columns=Math.ceil(Math.sqrt(actors));
ids.forEach((id,i)=>add(id,'agent',[(i%columns)*20,0,Math.floor(i/columns)*20]));
const props=Number(process.argv[3] ?? 2000);
if(!Number.isSafeInteger(props)||props<1||props>10000)throw new RangeError('Expected 1 to 10000 props');
for(let i=0;i<props;i++)add('prop_'+i,'prop',[(i%50)*2-10,1.2,Math.floor(i/50)*2-10]);
const spatial=new SpatialSystem({store}),physics={getPosition:id=>positions.get(id),getRotation:()=>[0,0,0,1],raycast:()=>null};
const perception=new WorldPerception({store,spatial,physics}),options={radius:8,horizontalFov:360,maxResults:16};
const separate=()=>ids.map(id=>perception.observe(id,options));
const groups=[];
for(let i=0;i<ids.length;i+=MAX_PERCEPTION_BATCH_ACTORS)groups.push(ids.slice(i,i+MAX_PERCEPTION_BATCH_ACTORS));
const batch=()=>groups.flatMap(group=>perception.observeMany(group,options).observations);
if(JSON.stringify(separate())!==JSON.stringify(batch()))throw new Error('Perception results diverged');
for(let i=0;i<5;i++){separate();batch();}
const samples={separate:[],batch:[]};
for(let i=0;i<15;i++)for(const name of i%2?['batch','separate']:['separate','batch']){
  const start=performance.now();(name==='batch'?batch:separate)();samples[name].push(performance.now()-start);
}
function stats(values){const sorted=[...values].sort((a,b)=>a-b),r=n=>Number(n.toFixed(3));return {p50:r(sorted[Math.floor(sorted.length/2)]),p95:r(sorted[Math.ceil(sorted.length*.95)-1]),samples:values.map(r)};}
console.log(JSON.stringify({schema:'agentscape.perception-benchmark.v1',cpu:os.cpus()[0].model,node:process.version,objects:store.size,actors:ids.length,options,warmup:5,rounds:15,raycast:'stub-no-hit (CPU bounds and selection benchmark only)',separate:stats(samples.separate),batch:stats(samples.batch)},null,2));
geometry.dispose();material.dispose();
