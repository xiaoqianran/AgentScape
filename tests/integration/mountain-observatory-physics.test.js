import {setImmediate} from 'node:timers/promises';
import * as THREE from 'three';
import {expect,test} from 'vitest';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createObservatoryPhysics} from '../../examples/mountain-observatory/physics.js';

async function run(blocked){
  const scene=new THREE.Scene(),model=createObservatoryPhysics({THREE,scene});
  let renders=0;
  const host=await attachNativeScene({scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){renders++;},extensions:{has:()=>false}},
    autoStart:false,staticMeshes:model.staticMeshes,onFixedStep:model.onFixedStep});
  try{
    model.install(host);
    const added=await host.scene.addModel({id:model.actorId,asset:'builtin://agent',position:model.start});
    expect(added.status).toBe('succeeded');
    const actorObject=host.world.store.get(model.actorId).object;
    const sample=()=>{
      expect(host.world.store.get(model.actorId).object).toBe(actorObject);
      const state=model.read();
      expect(state.bridgeSupported).toBe(true);
      return state.actor;
    };
    model.setBlocked(blocked);
    for(let i=0;i<4;i++)host.scene.step();
    expect(model.read().bridgeSupported).toBe(true);
    expect(model.read().bridgeRay).toBe(blocked?'observatory-bridge-barrier':null);
    const trajectory=[sample()];
    async function act(interaction){
      const job=host.scene.interact({actor:model.actorId,...interaction});
      for(let i=0;i<6000&&host.scene.getJob(job.id).status==='running';i++){
        host.scene.step();
        if(i%12===0){trajectory.push(sample());await setImmediate();}
        else await Promise.resolve();
      }
      expect(host.scene.getJob(job.id).status).not.toBe('running');
      const terminal=await host.scene.waitJob(job.id);
      trajectory.push(sample());
      return terminal;
    }
    const navTo=position=>act({action:'navigate',position});
    const reached=target=>{
      const [x,,z]=sample();
      expect(Math.hypot(x-target[0],z-target[2])).toBeLessThan(.8);
    };
    const visited=()=>[...new Set(trajectory.map(([x])=>x< -12?'west':x>12?'east':'bridge'))];
    const checkBlocked=async revision=>{
      const nav=await navTo(model.target);
      expect(nav.status).not.toBe('succeeded');
      expect(model.read().actor[0]).toBeLessThan(0);
      expect(model.read().bridgeRay).toBe('observatory-bridge-barrier');
      expect(model.read().revision).toBe(revision);
    };
    if(blocked){
      await checkBlocked(0);
      expect(model.read().record).toBeNull();
    }else{
      expect((await navTo(model.bridgeTarget)).status).toBe('succeeded');reached(model.bridgeTarget);
      expect((await navTo(model.target)).status).toBe('succeeded');reached(model.target);
      expect(visited()).toEqual(['west','bridge','east']);
      expect(trajectory.some(p=>p[0]>-12&&p[0]<12&&Math.abs(p[2])<1.4)).toBe(true);
      expect(model.read().actor[0]).toBeGreaterThan(52);
      const use=await act({action:'invoke',target:model.stationId,name:model.stationAction});
      expect(use.status).toBe('succeeded');
      expect(use.result.verification.status).toBe('verified');
      const record=model.read().record;
      expect(record).toMatchObject({revision:1,returned:true,kind:'kinematic-key-readback'});
      expect(record.travel).toBeGreaterThan(.06);

      // Match the browser route, without a render loop or a new actor.
      trajectory.length=0;trajectory.push(sample());
      expect((await navTo(model.bridgeTarget)).status).toBe('succeeded');reached(model.bridgeTarget);
      expect((await navTo(model.start)).status).toBe('succeeded');reached(model.start);
      expect(visited()).toEqual(['east','bridge','west']);
      model.setBlocked(true);
      await checkBlocked(1);
      expect(model.read().record).toEqual(record);
    }
    expect(renders).toBe(0);
  }finally{host.close();model.dispose();}
}
test('headless native actor crosses the bridge, records, returns and refuses the blocked repeat without rendering',()=>run(false),20000);
test('fixed bridge blocker prevents successful navigation in a headless native host',()=>run(true),20000);

test('cancelled measurement does not publish evidence or leave a movement lease; the next action uses the actual recovered key pose',async()=>{
  const scene=new THREE.Scene(),model=createObservatoryPhysics({THREE,scene});
  const host=await attachNativeScene({scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
    autoStart:false,staticMeshes:model.staticMeshes,onFixedStep:model.onFixedStep});
  const pulse=async()=>{host.scene.step();await Promise.resolve();};
  try{
    model.install(host);
    const added=await host.scene.addModel({id:model.actorId,asset:'builtin://agent',position:model.target});
    expect(added.status).toBe('succeeded');
    for(let i=0;i<4;i++)await pulse();
    const invoke=()=>host.scene.interact({action:'invoke',actor:model.actorId,target:model.stationId,name:model.stationAction});
    const first=invoke();
    await setImmediate();
    for(let i=0;i<40&&model.read().key[1]>.89;i++)await pulse();
    expect(model.read().actionActive).toBe(true);
    expect(model.read().key[1]).toBeLessThan(.89);
    expect(await host.world.locomotion.navigate(model.actorId,model.start)).toMatchObject({reason:'LOCOMOTION_RESERVED'});
    host.scene.cancelJob(first.id);
    const cancelled=await host.scene.waitJob(first.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.result.verification.status).not.toBe('verified');
    expect(model.read().record).toBeNull();
    for(let i=0;i<4;i++)await pulse();
    expect(model.read().actionActive).toBe(false);
    expect(model.read().key[1]).toBeCloseTo(.92,3);
    const second=invoke();
    for(let i=0;i<120&&host.scene.getJob(second.id).status==='running';i++)await pulse();
    const terminal=await host.scene.waitJob(second.id);
    expect(terminal.status).toBe('succeeded');
    expect(terminal.result.verification.status).toBe('verified');
    expect(model.read().record.revision).toBe(1);
  }finally{host.close();model.dispose();}
},20000);
