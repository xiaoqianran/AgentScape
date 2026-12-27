import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createSession } from '../../application/createSession.js';
import { createMonumentHall } from '../../modules/world/content/monumentHall.js';
import { createPosture } from '../../examples/rehearsal-loft/posture.js';

const bench = {
  schema:'agentscape.asset-recipe',
  schemaVersion:1,
  id:'fixture/posture-bench',
  parts:[{id:'body',position:[0,.255,0],geometry:{type:'box',size:[.68,.07,.30]}}],
  capabilities:{level:'physical',physics:{body:'fixed',mass:1,friction:.5,
    colliders:[{shape:'box',halfExtents:[.34,.035,.15],translation:[0,.255,0]}]}},
};

async function withPosture({worker=[0,0,.35], support=true,maxLoad}={}, run) {
  const {scene,world}=createSession(null,{environmentFactory:()=>createMonumentHall({loadAssets:false})});
  try {
    await world.init();
    expect((await scene.addModel({id:'worker',asset:'builtin://agent',position:worker})).status).toBe('succeeded');
    if(support) expect((await scene.addModel({id:'piano_bench',asset:bench,position:[0,0,.91]})).status).toBe('succeeded');
    // Use the shipped bones and clips. Images are irrelevant in this headless physics regression.
    const data=readFileSync(new URL('../../public/assets/agent-robot.glb',import.meta.url));
    const gltf=await new GLTFLoader().register(()=>({name:'NoImages',loadTexture:()=>Promise.resolve(new THREE.Texture())}))
      .parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    const actor=world.store.get('worker').object;
    actor.add(gltf.scene);
    actor.animations=gltf.animations;
    const anchor=new THREE.Object3D();
    anchor.position.set(0,.29,.91);
    const posture=createPosture({THREE,world,actorId:'worker',benchId:'piano_bench',seat:{anchor,maxLoad}});
    const drive=promise=>{
      promise.catch(()=>{});
      for(let i=0;i<50;i++){posture.update(1/60);scene.step();}
      return promise;
    };
    try { await run({posture,drive,world}); } finally { posture.dispose(); }
  } finally { scene.close();world.dispose(); }
}

describe('rehearsal loft posture / real robot clips on Rapier',()=>{
  it('refuses an overloaded seat before claiming it',async()=>{
    await withPosture({maxLoad:40},async({posture})=>{
      await expect(posture.sit()).rejects.toMatchObject({code:'LOFT_SEAT_OVERLOAD'});
      expect(posture.read().posture).toBe('standing');
    });
  });
  it('sits with bent legs, real seat and floor support; stands without teleporting',async()=>{
    await withPosture({worker:[.179,0,.341]},async({posture,drive})=>{
      const before=posture.read().actorPosition;
      const seated=await drive(posture.sit());
      expect(seated).toMatchObject({posture:'seated',seatId:'piano_bench',actorPosition:before,
        evidence:{supported:true,legsBent:true,seatHit:{id:'piano_bench'}}});
      expect(seated.evidence.pelvis[1]-seated.evidence.seatHit.point[1]).toBeCloseTo(.029,2);
      expect(seated.evidence.floorHits.map(hit=>hit.point[1])).toEqual([0,0]);
      expect(posture.reach([0,.77,.43])).toMatchObject({reached:true,physicsContact:false,error:0});
      expect(posture.reach([5,5,5])).toMatchObject({reached:false,physicsContact:false});
      posture.releaseReach();
      const stood=await drive(posture.stand());
      expect(stood).toMatchObject({posture:'standing',actorPosition:before,evidence:null});
    });
  });

  it('rejects both a decorative seat and a distant actor',async()=>{
    await withPosture({support:false},async({posture})=>{
      await expect(posture.sit()).rejects.toMatchObject({code:'LOFT_SEAT_SUPPORT_MISSING'});
    });
    await withPosture({worker:[-2,0,-2]},async({posture})=>{
      await expect(posture.sit()).rejects.toMatchObject({code:'LOFT_SEAT_REQUIRES_PHYSICAL_APPROACH'});
    });
  });

  it('clears seated evidence after the physical support is removed',async()=>{
    await withPosture({},async({posture,drive,world})=>{
      await drive(posture.sit());
      world.commands.remove('piano_bench');
      posture.update(1/60);
      expect(posture.read()).toMatchObject({posture:'standing',seatId:null,evidence:null});
    });
  });
});
