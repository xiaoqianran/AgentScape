import * as THREE from 'three';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {ObjectStore} from '../../../modules/world/runtime/ObjectStore.js';
import {LocomotionSystem} from '../../../modules/world/runtime/systems/LocomotionSystem.js';
import {createRapierPhysicsSystem} from '../../../tests/helpers/createRapierPhysicsSystem.js';
import {createRecastNavigationSystem} from '../../../tests/helpers/createRecastNavigationSystem.js';

const agent={id:'benchmark-agent',type:'agent',source:{kind:'builtin'},actions:['navigate'],
 physics:{body:'kinematic',navigationObstacle:false,colliders:[{shape:'capsule',halfHeight:.53,radius:.32,translation:[0,.85,0]}]}};
const percentile=(values,q)=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*q)-1]??null;

// Distributed perpendicular crossings: 8/16/32 intersections, not a claim
// that 64 agents can resolve arbitrary dense single-junction traffic.
export async function measureCrowd(count,{scenario="distributed-perpendicular-crossings"}={}){
 if(![16,32,64].includes(count))throw new RangeError('expected 16/32/64 agents');
 const dense=scenario==='dense-central-junction';
 if(!dense&&scenario!=='distributed-perpendicular-crossings')throw new RangeError('unknown scenario');
 const timeout=dense?65:15;
 const physics=createRapierPhysicsSystem();await physics.init();
 const store=new ObjectStore(),floor=new THREE.Mesh(new THREE.BoxGeometry(dense?80:64,.2,dense?80:40));floor.position.y=-.1;floor.updateMatrixWorld(true);
 physics.addEnvironment([{shape:'box',halfExtents:[dense?40:32,.1,dense?40:20],translation:[0,-.1,0]}]);
 const navigation=createRecastNavigationSystem({store,environmentRoots:[floor]});
 const locomotion=new LocomotionSystem({store,physics,navigation});
 const paths=[];
 try{
   if(dense){
     // Four perpendicular traffic streams, two lanes each, four/several
     // queued actors per lane. Distinct exits beyond the conflict zone.
     const perLane=count/8;
     for(let stream=0;stream<4;stream++)for(let lane=0;lane<2;lane++)for(let k=0;k<perLane;k++){
       const lateral=.9+lane*1.45,entry=6+k*1.7,exit=8+(perLane-1-k)*1.7;
       const [start,target]=stream===0?[[-entry,.05,lateral],[exit,0,lateral]]:
         stream===1?[[entry,.05,-lateral],[-exit,0,-lateral]]:
         stream===2?[[-lateral,.05,-entry],[-lateral,0,exit]]:
         [[lateral,.05,entry],[lateral,0,-exit]];
       paths.push({id:'s'+stream+'l'+lane+'q'+k,start,target});
     }
   }else for(let pair=0;pair<count/2;pair++){
     const x=(pair%8-3.5)*7,z=(Math.floor(pair/8)-1.5)*8;
     paths.push({id:'a'+pair,start:[x-2.5,.05,z],target:[x+2.5,0,z]},{id:'b'+pair,start:[x,.05,z+2.5],target:[x,0,z-2.5]});
   }
   for(const {id,start} of paths){
     const object=new THREE.Group();object.position.fromArray(start);object.updateMatrixWorld(true);
     store.add(id,{id,assetId:agent.id,manifest:agent,object,state:{},active:true});
     physics.addObject(id,agent,object);
   }
   const tick=()=>{locomotion.update(1/60);physics.step(1/60,store);};
   for(let i=0;i<15;i++)tick();
   const start=performance.now();await navigation.ensureCurrent();const navBuildMs=performance.now()-start;
   let results;const done=Promise.all(paths.map(({id,target})=>locomotion.navigate(id,target,{speed:2,timeout}))).then(value=>results=value);
   let minimum=Infinity,overlapTicks=0,steps=0;const cpu=[];
   const started=performance.now();
   for(;steps<60*(timeout+1)&&!results;steps++){
     if(steps%10===0)await new Promise(resolve=>setImmediate(resolve));
     const t=performance.now();tick();cpu.push(performance.now()-t);
     const poses=paths.map(({id})=>physics.getPosition(id));
     let nearest=Infinity;
     for(let a=0;a<poses.length;a++)for(let b=a+1;b<poses.length;b++)nearest=Math.min(nearest,Math.hypot(poses[a][0]-poses[b][0],poses[a][2]-poses[b][2]));
     minimum=Math.min(minimum,nearest);if(nearest<.58)overlapTicks++;
   }
   if(!results)locomotion.cancelAll();await done;
   const statuses=Object.create(null);
   for(const result of results){const key=result.status+':'+(result.reason??'');statuses[key]=(statuses[key]??0)+1;}
   return {agents:count,scenario,intersections:dense?1:count/2,arrived:results.filter(r=>r.status==='arrived').length,
     statuses,failures:results.filter(r=>r.status!=='arrived').map(r=>({id:r.id,status:r.status,reason:r.reason,position:physics.getPosition(r.id),hits:r.hits})),steps,simulatedSeconds:steps/60,navBuildMs,wallMs:performance.now()-started,
     cpuStepMs:{samples:cpu.length,p50:percentile(cpu,.5),p95:percentile(cpu,.95),max:Math.max(...cpu)},minimumSeparation:minimum,overlapTicks};
 }finally{locomotion.cancelAll();navigation.dispose();physics.dispose();floor.geometry.dispose();floor.material.dispose();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 for(const count of [16,32,64])console.log(JSON.stringify(await measureCrowd(count)));
}
