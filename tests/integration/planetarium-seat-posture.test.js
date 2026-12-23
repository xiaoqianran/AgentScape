import {setImmediate} from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createSession } from '../../application/createSession.js';
import { createMonumentHall } from '../../modules/world/content/monumentHall.js';
import { createPosture } from '../../modules/world/runtime/animation/SeatPosture.js';
import { seatDesigns,visitors,seatSlot,seatColliders } from '../../examples/planetarium-lounge/seats.js';
const data=readFileSync(new URL('../../public/assets/agent-robot.glb',import.meta.url));
const readRig=()=>new GLTFLoader().register(()=>({name:'NoImages',loadTexture:()=>Promise.resolve(new THREE.Texture())}))
  .parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
const recipe=design=>({schema:'agentscape.asset-recipe',schemaVersion:1,id:'fixture/'+design.id,
  parts:design.parts.map((p,i)=>({id:'part'+i,position:p.position,geometry:{type:'box',size:p.size}})),
  capabilities:{level:'physical',physics:{body:'fixed',mass:1,friction:.5,colliders:seatColliders(design)}}});
async function fixture(run,{designs=seatDesigns}={}) {
  const {scene,world}=createSession(null,{environmentFactory:()=>createMonumentHall({loadAssets:false})});
  const controllers=[];
  try {
    await world.init();
    for(const design of designs) {
      const result=await scene.addModel({id:design.id,asset:recipe(design),transform:{position:design.position,quaternion:new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),design.yaw).toArray(),scale:1}});
      expect(result.status,JSON.stringify(result)).toBe('succeeded');
    }
    async function visitor(spec,design=designs.find(d=>d.id===spec.seat),position=null) {
      const slot=seatSlot(design);
      const delta=new THREE.Vector3(0,0,-slot.standingOffset).applyAxisAngle(new THREE.Vector3(0,1,0),design.yaw);
      const stance=delta.add(new THREE.Vector3(...design.position)).toArray();
      const added=await scene.addModel({id:spec.id,asset:'builtin://agent',transform:{scale:spec.scale,position:position??stance,quaternion:[0,0,0,1]}});
      expect(added.status,JSON.stringify(added)).toBe('succeeded');
      const rig=await readRig(), actor=world.store.get(spec.id).object;
      actor.add(rig.scene);actor.animations=rig.animations;
      const control=createPosture({THREE,world,actorId:spec.id,benchId:design.id,seat:slot});
      controllers.push(control);
      return control;
    }
    let tick=0;
    const step=(n=1)=>{for(let i=0;i<n;i++){scene.step();tick++;for(const c of controllers)c.update(1/60,tick);}};
    const drive=promise=>{promise.catch(()=>{});step(50);return promise;};
    await run({world,scene,visitor,step,drive,controllers});
  } finally {controllers.forEach(c=>c.dispose());scene.close();world.dispose();}
}
describe('planetarium lounge: geometry-parameterized seat posture',()=>{
  it('shares the same action across two physical seat designs and two actor heights; reserves movement until standing',async()=>{
    await fixture(async({world,visitor,drive})=>{
      for(const spec of visitors){
        const c=await visitor(spec),initial=world.physics.getPosition(spec.id);
        const sit=await drive(c.sit());
        expect(world.store.get(spec.id).object.scale.x).toBe(spec.scale);
        expect(sit.evidence.pelvis[1]-sit.evidence.seatHit.point[1]).toBeCloseTo(.029*spec.scale,2);
        expect(sit).toMatchObject({posture:'seated',seatId:spec.seat,evidence:{supported:true,legsBent:true,
          loadBearingVerified:false,physicsContact:false,seatHit:{id:spec.seat}}});
        expect(world.locomotion.reserveMovement(spec.id,Symbol())).toBeNull();
        expect(world.physics.getPosition(spec.id)).toEqual(initial);
        expect(await drive(c.stand())).toMatchObject({posture:'standing',seatId:null,evidence:null});
        const lease=world.locomotion.reserveMovement(spec.id,Symbol());expect(lease).toBeTypeOf('function');lease();
      }
    });
  });
  it('physically refines the real navigation arrival tolerance instead of extending the hip beyond its reach',async()=>{
    await fixture(async({world,visitor,step})=>{
      // Replayed from the first production browser failure: default
      // navigation stopped 17.4 cm short of the authored approach.
      for (const [i,start] of [[0,[-2,.006,-.734]],[1,[1.154,.006,0]]]) {
        const spec=visitors[i],a=await visitor(spec,seatDesigns[i],start);
        const initial=world.physics.getPosition(spec.id);
        let settled=false;
        const p=a.sit().finally(()=>{settled=true;});p.catch(()=>{});
        for(let j=0;j<480&&!settled;j++){step();await setImmediate();}
        const value=await p;
        expect(value).toMatchObject({posture:'seated',evidence:{supported:true}});
        const final=world.physics.getPosition(spec.id);
        expect(Math.hypot(final[0]-initial[0],final[2]-initial[2])).toBeGreaterThan(.10);
        const target=a.approachPosition();
        expect(Math.hypot(final[0]-target[0],final[2]-target[2])).toBeLessThan(.055);
      }
    });
  });
  it('cancels a refining approach and releases its precise seat and movement reservation',async()=>{
    await fixture(async({world,visitor,step})=>{
      const a=await visitor(visitors[0],seatDesigns[0],[-2,.006,-.734]);
      const abort=new AbortController();
      let settled=false;
      const p=a.sit({signal:abort.signal}).finally(()=>{settled=true;});p.catch(()=>{});
      step();await setImmediate();abort.abort();
      for(let i=0;i<60&&!settled;i++){step();await setImmediate();}
      await expect(p).rejects.toMatchObject({code:'LOFT_POSTURE_CANCELLED'});
      expect(a.read().posture).toBe('standing');
      const lease=world.locomotion.reserveMovement(visitors[0].id,Symbol());
      expect(lease).toBeTypeOf('function');lease();
    });
  });
  it('keeps seat reserved through seated state, releases on stand, and clears on seat removal',async()=>{
    await fixture(async({world,visitor,drive,step})=>{
      const a=await visitor(visitors[0]),b=await visitor({...visitors[0],id:'other'},seatDesigns[0],[-4,0,-2]);
      await drive(a.sit());
      await expect(b.sit()).rejects.toMatchObject({code:'LOFT_SEAT_OCCUPIED'});
      await drive(a.stand());
      await expect(b.sit()).rejects.toMatchObject({code:'LOFT_SEAT_REQUIRES_PHYSICAL_APPROACH'});
      await drive(a.sit());
      world.commands.remove('lounge-bench');step();
      expect(a.read()).toMatchObject({posture:'standing',evidence:null});
      const lease=world.locomotion.reserveMovement(visitors[0].id,Symbol());expect(lease).toBeTypeOf('function');lease();
    });
  });
  it('does not mutate a replacement actor or retain an old seat reservation on actor deletion',async()=>{
    await fixture(async({world,visitor,drive,step,scene})=>{
      const a=await visitor(visitors[0]); const pending=a.sit();pending.catch(()=>{});step(8);
      world.commands.remove(visitors[0].id);
      const b=await visitor(visitors[0]);step();
      await expect(pending).rejects.toBeDefined();
      expect(world.store.get(visitors[0].id).object.animations.length).toBeGreaterThan(0);
      await drive(b.sit());expect(b.read().posture).toBe('seated');
      await drive(b.stand());
    });
  });
  it('rejects a narrow post pretending to be a full physical seat',async()=>{
    const fake={...seatDesigns[0],parts:[{size:[.09,.07,.30],position:[0,.255,0]}]};
    await fixture(async({visitor})=>{
      const a=await visitor(visitors[0],fake);
      await expect(a.sit()).rejects.toMatchObject({code:'LOFT_SEAT_SUPPORT_MISSING'});
      expect(a.read().posture).toBe('standing');
    },{designs:[fake]});
  });
  it('does not report a successful stand under a new low overhead obstruction',async()=>{
    await fixture(async({world,visitor,drive,step})=>{
      const a=await visitor(visitors[0]);
      await drive(a.sit());
      const stance=world.physics.getPosition(visitors[0].id);
      const obstacle=new THREE.Object3D();obstacle.position.set(stance[0],1.5,stance[2]);
      world.physics.addObject('low-beam',{physics:{body:'fixed',mass:1,colliders:[{shape:'box',halfExtents:[.30,.10,.30]}]}},obstacle);
      step();
      await expect(a.stand()).rejects.toBeDefined();
      expect(a.read().posture).toBe('seated');
      world.physics.removeObject('low-beam');
      expect(await drive(a.stand())).toMatchObject({posture:'standing'});
    });
  });
  it('cancels a partial transition without succeeding and allows a new sit',async()=>{
    await fixture(async({visitor,drive,step})=>{
      const a=await visitor(visitors[0]),abort=new AbortController();
      const p=a.sit({signal:abort.signal});p.catch(()=>{});step(8);abort.abort();
      await expect(p).rejects.toMatchObject({code:'LOFT_POSTURE_CANCELLED'});
      expect(a.read().posture).toBe('standing');
      await drive(a.sit());expect(a.read().posture).toBe('seated');
    });
  });
});
