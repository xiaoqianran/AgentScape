import { describe,expect,it,vi } from 'vitest';
import * as THREE from 'three';
import { createRapierPhysicsSystem } from '../helpers/createRapierPhysicsSystem.js';
import { createJoltPhysicsSystem } from '../helpers/createJoltPhysicsSystem.js';

const box=(physics={})=>({
  id:'box',source:{kind:'builtin'},
  physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.5,.5,.5]}],...physics}
});
const storeFor=(entries)=>new Map(entries.map(([id,object])=>[id,{id,object}]));

describe.each([['rapier',createRapierPhysicsSystem],['jolt',createJoltPhysicsSystem]])('%s semantic collision events',(_name,createPhysics)=>{
  it('emits sensor enter/exit without exposing native handles',async()=>{
    const physics=createPhysics();
    await physics.init();
    try {
      const sensor=new THREE.Object3D(), target=new THREE.Object3D();
      physics.addObject('sensor_01',box({sensor:true}),sensor);
      physics.addObject('target_01',box(),target);
      const store=storeFor([['sensor_01',sensor],['target_01',target]]);

      physics.step(1/60,store);
      expect(physics.getCollisionEvents()).toEqual([{
        type:'sensor-entered',
        a:expect.objectContaining({kind:'object'}),
        b:expect.objectContaining({kind:'object'})
      }]);

      physics.setPosition('target_01',[3,0,0]);
      physics.step(1/60,store);
      expect(physics.getCollisionEvents()).toEqual([{
        type:'sensor-exited',
        a:expect.objectContaining({kind:'object'}),
        b:expect.objectContaining({kind:'object'})
      }]);
    } finally { physics.dispose(); }
  });

  it('refreshes watcher membership, filters and identity without rescanning stable frames',async()=>{
    const physics=createPhysics();
    await physics.init();
    try {
      const target=new THREE.Object3D(),watch=new THREE.Object3D();
      const store=storeFor([['watch',watch],['target',target]]);
      const tick=()=>physics.step(1/60,store);
      const eventTypes=()=>physics.getCollisionEvents().map(event=>event.type);
      const scans=vi.spyOn(physics.colliderRuntime,'entries');
      physics.addObject('watch',box(),watch);
      physics.addObject('target',box(),target);
      tick();tick();tick();
      expect(eventTypes()).toEqual([]);
      expect(scans).toHaveBeenCalledTimes(1);
      expect(physics.setSensor('watch',true)).toBe(true);
      tick();tick();
      expect(physics.getCollisionEvents({clear:false})).toHaveLength(1);
      expect(eventTypes()).toEqual(['sensor-entered']);
      expect(scans).toHaveBeenCalledTimes(2);
      expect(physics.setSensor('watch',false)).toBe(true);
      tick();expect(eventTypes()).toEqual([]); // Last watcher removed: legacy pair-clearing behavior.
      physics.removeObject('watch');
      physics.addObject('watch',box({sensor:true}),watch);
      tick();expect(eventTypes()).toEqual(['sensor-entered']);
      expect(physics.setCollisionFilter('watch',{groups:['sensor'],collidesWith:[]})).toBe(true);
      tick();expect(eventTypes()).toEqual(['sensor-exited']);
      physics.resetWorld();
      tick();expect(eventTypes()).toEqual([]);
    } finally { physics.dispose(); }
  });

  it('emits collision start/end only for watched solid bodies',async()=>{
    const physics=createPhysics();
    await physics.init();
    try {
      const watched=new THREE.Object3D(), target=new THREE.Object3D();
      physics.addObject('watched_01',box({body:'dynamic',gravityScale:0,collisionEvents:true}),watched);
      physics.addObject('target_01',box(),target);
      const store=storeFor([['watched_01',watched],['target_01',target]]);

      physics.step(1/60,store);
      expect(physics.getCollisionEvents().map((e)=>e.type)).toContain('collision-started');

      physics.setPosition('watched_01',[3,0,0]);
      physics.step(1/60,store);
      expect(physics.getCollisionEvents().map((e)=>e.type)).toContain('collision-ended');
    } finally { physics.dispose(); }
  });
});
