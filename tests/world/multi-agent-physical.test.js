import * as THREE from 'three';
import {describe,it,expect} from 'vitest';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {LocomotionSystem} from '../../modules/world/runtime/systems/LocomotionSystem.js';
import {SpatialSystem} from '../../modules/world/runtime/systems/SpatialSystem.js';
import {WorldPerception} from '../../modules/world/runtime/WorldPerception.js';
import {createRapierPhysicsSystem} from '../helpers/createRapierPhysicsSystem.js';
import {createRecastNavigationSystem} from '../helpers/createRecastNavigationSystem.js';

const agentManifest={id:'agent',type:'agent',source:{kind:'builtin'},actions:['navigate'],
  physics:{body:'kinematic',navigationObstacle:false,colliders:[{shape:'capsule',halfHeight:.53,radius:.32,translation:[0,.85,0]}]}};

async function setup(){
  const physics=createRapierPhysicsSystem();await physics.init();
  const store=new ObjectStore();
  const floor=new THREE.Mesh(new THREE.BoxGeometry(12,.2,12));floor.position.y=-.1;floor.updateMatrixWorld(true);
  physics.addEnvironment([{shape:'box',halfExtents:[6,.1,6],translation:[0,-.1,0]}]);
  const add=(id,manifest,position,size,offsetY)=>{
    const object=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(...size));
    mesh.position.y=offsetY;object.add(mesh);object.position.fromArray(position);object.updateMatrixWorld(true);
    store.add(id,{id,assetId:manifest.id,manifest,object,state:{},active:true});
    physics.addObject(id,manifest,object);
  };
  const navigation=createRecastNavigationSystem({store,environmentRoots:[floor]});
  const locomotion=new LocomotionSystem({store,physics,navigation});
  const spatial=new SpatialSystem({store,physics});
  const perception=new WorldPerception({store,physics,spatial});
  const step=()=>{locomotion.update(1/60);physics.step(1/60,store);};
  const dispose=()=>{locomotion.cancelAll();navigation.dispose();physics.dispose();for(const record of store.values())record.object.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});floor.geometry.dispose();floor.material.dispose();};
  return {physics,store,add,navigation,locomotion,perception,step,dispose};
}

describe('real Rapier + Recast multi-agent',()=>{
  it('walks two head-on characters to their opposite goals without substantial body overlap',async()=>{
    const f=await setup();
    try{
      f.add('a',agentManifest,[0,.05,3],[.64,1.7,.64],.85);
      f.add('b',agentManifest,[0,.05,-3],[.64,1.7,.64],.85);
      for(let i=0;i<15;i++)f.step();
      await f.navigation.ensureCurrent();
      const first=f.locomotion.navigate('a',[0,0,-3],{speed:1.8,timeout:15});
      const second=f.locomotion.navigate('b',[0,0,3],{speed:1.8,timeout:15});
      let results=null;const done=Promise.all([first,second]).then(value=>results=value);
      let minimum=Infinity,avoided=false;
      for(let i=0;i<60*18&&!results;i++){
        if(i%10===0)await new Promise(resolve=>setImmediate(resolve));
        f.step();
        const a=f.physics.getPosition('a'),b=f.physics.getPosition('b');
        minimum=Math.min(minimum,Math.hypot(a[0]-b[0],a[2]-b[2]));
        avoided||=f.locomotion.status('a').avoidanceCount>0||f.locomotion.status('b').avoidanceCount>0;
      }
      if(!results)f.locomotion.cancelAll();
      await done;
      expect(results.map(result=>result.status)).toEqual(['arrived','arrived']);
      expect(avoided).toBe(true);
      expect(minimum).toBeGreaterThan(.58);
      expect(f.physics.getPosition('a')[2]).toBeLessThan(-2.7);
      expect(f.physics.getPosition('b')[2]).toBeGreaterThan(2.7);
    }finally{f.dispose();}
  },30000);

  it('uses live physical ray evidence for batch perception across a wall',async()=>{
    const f=await setup();
    try{
      f.add('a',agentManifest,[0,0,2],[.64,1.7,.64],.85);
      f.add('b',agentManifest,[0,0,-2],[.64,1.7,.64],.85);
      const wall={id:'wall',type:'prop',actions:[],physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[2,1.25,.15],translation:[0,1.25,0]}]}};
      f.add('wall',wall,[0,0,0],[4,2.5,.3],1.25);
      f.step();
      const report=f.perception.observeMany(['a','b'],{radius:8,horizontalFov:360,includeOccluded:true});
      for(const [i,target] of [[0,'b'],[1,'a']]){
        expect(report.observations[i].observations.find(x=>x.id===target)).toMatchObject({visibility:'occluded',occluder:{id:'wall'}});
      }
      f.physics.removeObject('wall');const record=f.store.get('wall');f.store.delete('wall');record.object.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});f.step();
      expect(f.perception.canSee('a','b',{horizontalFov:360})).toMatchObject({visible:true,reason:'VISIBLE'});
    }finally{f.dispose();}
  },15000);
});

it('follows a slower moving character on the same lane without body overlap',async()=>{
 const f=await setup();
 try{
   f.add('follower',agentManifest,[0,.05,4],[.64,1.7,.64],.85);
   f.add('leader',agentManifest,[0,.05,2],[.64,1.7,.64],.85);
   for(let i=0;i<15;i++)f.step();
   await f.navigation.ensureCurrent();
   const lead=f.locomotion.navigate('leader',[0,0,-4],{speed:1.15,timeout:18});
   const follow=f.locomotion.navigate('follower',[0,0,-2.6],{speed:2.8,timeout:18});
   let results;const done=Promise.all([lead,follow]).then(r=>results=r);
   let min=Infinity,maxLateral=0,followed=false;
   for(let i=0;i<60*19&&!results;i++){
     if(i%10===0)await new Promise(resolve=>setImmediate(resolve));
     f.step();
     const a=f.physics.getPosition('follower'),b=f.physics.getPosition('leader');
     min=Math.min(min,Math.hypot(a[0]-b[0],a[2]-b[2]));maxLateral=Math.max(maxLateral,Math.abs(a[0]));
     followed||=f.locomotion.status('follower').avoidanceCount>0;
   }
   if(!results)f.locomotion.cancelAll();
   await done;
   expect(results.map(r=>r.status)).toEqual(['arrived','arrived']);
   expect(followed).toBe(true);expect(min).toBeGreaterThan(.58);
   expect(maxLateral).toBeLessThan(.3);
 }finally{f.dispose();}
},30000);

it('coordinates two perpendicular physical routes without body overlap or deadlock',async()=>{
 const f=await setup();
 try{
   f.add('a',agentManifest,[-3,.05,0],[.64,1.7,.64],.85);
   f.add('b',agentManifest,[0,.05,3],[.64,1.7,.64],.85);
   for(let i=0;i<15;i++)f.step();
   await f.navigation.ensureCurrent();
   const a=f.locomotion.navigate('a',[3,0,0],{speed:2,timeout:14});
   const b=f.locomotion.navigate('b',[0,0,-3],{speed:2,timeout:14});
   let results;const done=Promise.all([a,b]).then(r=>results=r);
   let minimum=Infinity,avoided=false;
   for(let i=0;i<60*15&&!results;i++){
     if(i%10===0)await new Promise(resolve=>setImmediate(resolve));f.step();
     const p=f.physics.getPosition('a'),q=f.physics.getPosition('b');
     minimum=Math.min(minimum,Math.hypot(p[0]-q[0],p[2]-q[2]));
     avoided||=f.locomotion.status('a').avoidanceCount>0||f.locomotion.status('b').avoidanceCount>0;
   }
   if(!results)f.locomotion.cancelAll();await done;
   expect(results.map(r=>r.status)).toEqual(['arrived','arrived']);
   expect(avoided).toBe(true);expect(minimum).toBeGreaterThan(.58);
 }finally{f.dispose();}
},30000);

it('lets four agents through two simultaneous perpendicular route conflicts',async()=>{
 const f=await setup();
 try{
   const paths=[['a',[-4,.05,-2],[-.8,0,-2]],['b',[-2,.05,-4],[-2,0,-.8]],['c',[.8,.05,2],[4,0,2]],['d',[2,.05,.8],[2,0,4]]];
   for(const [id,start] of paths)f.add(id,agentManifest,start,[.64,1.7,.64],.85);
   for(let i=0;i<15;i++)f.step();await f.navigation.ensureCurrent();
   let results;const done=Promise.all(paths.map(([id,,target])=>f.locomotion.navigate(id,target,{speed:2,timeout:14}))).then(r=>results=r);
   let minimum=Infinity;
   for(let i=0;i<60*15&&!results;i++){
     if(i%10===0)await new Promise(resolve=>setImmediate(resolve));f.step();
     const poses=paths.map(([id])=>f.physics.getPosition(id));
     for(let a=0;a<poses.length;a++)for(let b=a+1;b<poses.length;b++)
       minimum=Math.min(minimum,Math.hypot(poses[a][0]-poses[b][0],poses[a][2]-poses[b][2]));
   }
   if(!results)f.locomotion.cancelAll();await done;
   expect(results.map(r=>r.status)).toEqual(['arrived','arrived','arrived','arrived']);
   expect(minimum).toBeGreaterThan(.58);
 }finally{f.dispose();}
},30000);

it('clears a real 32-agent central junction with queued traffic instead of treating intentional waiting as stuck',async()=>{
 const {measureCrowd}=await import('../../dev/experiments/world/crowd-conflicts-baseline.mjs');
 const report=await measureCrowd(32,{scenario:'dense-central-junction'});
 expect(report.arrived).toBe(32);expect(report.overlapTicks).toBe(0);expect(report.failures).toEqual([]);
},30000);
