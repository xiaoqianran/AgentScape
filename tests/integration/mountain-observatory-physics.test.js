import {setImmediate} from 'node:timers/promises';
import * as THREE from 'three';
import {expect,test} from 'vitest';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createObservatoryPhysics} from '../../examples/mountain-observatory/physics.js';

async function run(blocked){
  const scene=new THREE.Scene(),model=createObservatoryPhysics({THREE,scene});
  const host=await attachNativeScene({scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
    autoStart:false,staticMeshes:model.staticMeshes,onFixedStep:model.onFixedStep});
  try{
    model.install(host);
    const added=await host.scene.addModel({id:model.actorId,asset:'builtin://agent',position:model.start});
    expect(added.status).toBe('succeeded');
    model.setBlocked(blocked);
    for(let i=0;i<4;i++)host.scene.step();
    expect(model.read().bridgeSupported).toBe(true);
    expect(model.read().bridgeRay).toBe(blocked?'observatory-bridge-barrier':null);
    const trajectory=[];
    async function act(interaction){
      const job=host.scene.interact({actor:model.actorId,...interaction});
      for(let i=0;i<6000&&host.scene.getJob(job.id).status==='running';i++){
        host.scene.step();
        if(i%12===0){trajectory.push(host.world.physics.getPosition(model.actorId));await setImmediate();}
        else await Promise.resolve();
      }
      expect(host.scene.getJob(job.id).status).not.toBe('running');
      return host.scene.waitJob(job.id);
    }
    const nav=await act({action:'navigate',position:model.target});
    if(blocked){
      expect(nav.status).not.toBe('succeeded');
      expect(model.read().actor[0]).toBeLessThan(0);
      expect(model.read().revision).toBe(0);
    }else{
      expect(nav.status).toBe('succeeded');
      expect(trajectory.some(p=>p[0]>-12&&p[0]<12&&Math.abs(p[2])<1.4)).toBe(true);
      expect(model.read().actor[0]).toBeGreaterThan(52);
      const use=await act({action:'invoke',target:model.stationId,name:model.stationAction});
      expect(use.status).toBe('succeeded');
      expect(use.result.verification.status).toBe('verified');
      expect(model.read().record).toMatchObject({revision:1,returned:true,kind:'kinematic-key-readback'});
      expect(model.read().record.travel).toBeGreaterThan(.06);
    }
  }finally{host.close();model.dispose();}
}
test('native actor crosses physical bridge and records actual key travel without any visual streaming module',()=>run(false),20000);
test('fixed bridge blocker prevents successful navigation in a headless native host',()=>run(true),20000);
