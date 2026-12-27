import {describe,it,expect} from 'vitest';
import {createValleyCommon} from '../../modules/world/content/valleyCommon.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {createRecastNavigationSystem} from '../helpers/createRecastNavigationSystem.js';

describe('Valley Common authored environment',()=>{
  it('is a deterministic reusable environment with explicit landmarks and a safe lifecycle',()=>{
    const a=createValleyCommon(),b=createValleyCommon();
    try{
      expect(a.id).toBe('valley-common');
      expect(a.layout.bounds).toEqual({min:[-19,-14.5],max:[19,14.5]});
      expect(a.humanSpawn.position).toEqual([0,0,10]);
      for(const name of ['South bank','North bank','Bridge walkable deck','River','Community hall floor','Workshop floor','Home floor','Valley trees'])
        expect(a.root.getObjectByName(name)).toBeTruthy();
      expect(a.colliders).toEqual(b.colliders);
      expect(a.colliders.some(c=>c.translation[2]===0&&c.halfExtents?.[0]===20)).toBe(false);
      expect(a.views.length).toBeGreaterThanOrEqual(4);
    }finally{a.dispose();a.dispose();b.dispose();}
  });
  it('uses the production Recast navmesh to cross the bridge and reach open buildings',async()=>{
    const env=createValleyCommon();
    const nav=createRecastNavigationSystem({store:new ObjectStore(),environmentRoots:[env.navigationRoot]});
    try{
      for(const target of [[0,0,-5],[-11,0,-7.4],[7,0,-7.4],[-10,0,7.4]]){
        const result=await nav.findPath([0,0,10],target);
        expect(result.reachable,JSON.stringify({target,reason:result.reason,path:result.path})).toBe(true);
      }
    }finally{nav.dispose();env.dispose();}
  },30000);
  it('rejects cross-river navigation when the bridge walkable mesh is removed',async()=>{
    const env=createValleyCommon();
    const bridge=env.root.getObjectByName('Bridge walkable deck');
    env.navigationRoot.remove(bridge);
    const nav=createRecastNavigationSystem({store:new ObjectStore(),environmentRoots:[env.navigationRoot]});
    try{
      const result=await nav.findPath([0,0,10],[0,0,-5]);
      expect(result.reachable).toBe(false);
    }finally{nav.dispose();bridge.geometry.dispose();env.dispose();}
  },30000);
});

import {setImmediate} from 'node:timers/promises';
import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';

it('physically walks the actual agent across the bridge with a verified engine job',async()=>{
 const env=createValleyCommon(), scene=new THREE.Scene();scene.add(env.root);
 const host=await attachNativeScene({scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},autoStart:false,colliders:env.colliders,navigationRoot:env.navigationRoot});
 try{
  const actor='valley_actor';
  await host.scene.addModel({id:actor,asset:'builtin://agent',position:[0,0,10]});
  for(let i=0;i<30;i++)host.scene.step();
  const before=host.world.physics.getPosition(actor);
  const job=host.scene.interact({action:'navigate',actor,position:[0,0,-5]});
  let minZ=before[2],maxX=0;
  for(let i=0;i<2500&&host.scene.getJob(job.id).status==='running';i++){
   host.scene.step();const [x,,z]=host.world.physics.getPosition(actor);if(Math.abs(z)<2)maxX=Math.max(maxX,Math.abs(x));minZ=Math.min(minZ,z);
   if(i%12===0)await setImmediate();else await Promise.resolve();
  }
  const terminal=await host.scene.waitJob(job.id);
  expect(terminal.result.verification.status).toBe('verified');
  expect(terminal.status,JSON.stringify(terminal)).toBe('succeeded');
  expect(minZ).toBeLessThan(-4.5);expect(maxX).toBeLessThan(2.05);
 }finally{host.close();env.dispose();}
},30000);

it('refuses the physical crossing when the bridge and its collider are removed',async()=>{
 const env=createValleyCommon(),scene=new THREE.Scene();scene.add(env.root);
 const bridge=env.root.getObjectByName('Bridge walkable deck');
 env.navigationRoot.remove(bridge);
 env.colliders=env.colliders.filter(c=>!(c.shape==='box'&&c.halfExtents[0]===2.4&&c.translation[2]===0));
 const host=await attachNativeScene({scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},autoStart:false,colliders:env.colliders,navigationRoot:env.navigationRoot});
 try{
  const actor='blocked_actor';await host.scene.addModel({id:actor,asset:'builtin://agent',position:[0,0,10]});
  for(let i=0;i<30;i++)host.scene.step();
  const job=host.scene.interact({action:'navigate',actor,position:[0,0,-5]});
  for(let i=0;i<1200&&host.scene.getJob(job.id).status==='running';i++){host.scene.step();if(i%12===0)await setImmediate();else await Promise.resolve();}
  const terminal=await host.scene.waitJob(job.id);
  expect(terminal.status).toBe('failed');
  expect(host.world.physics.getPosition(actor)[2]).toBeGreaterThan(2);
 }finally{host.close();bridge.geometry.dispose();env.dispose();}
},30000);
