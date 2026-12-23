import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createSession } from '../../application/createSession.js';
import { createMonumentHall } from '../../modules/world/content/monumentHall.js';
import { createLadderPose } from '../../examples/rehearsal-loft/ladder-pose.js';

it('measures real robot fingertips and sole markers on leaning rungs without moving the native actor',async()=>{
  const {scene,world}=createSession(null,{environmentFactory:()=>createMonumentHall({loadAssets:false})});
  try {
    await world.init();
    const actorId='loft_climber', y=.59;
    expect((await scene.addModel({id:actorId,asset:'builtin://agent',position:[.55,y,1.75+.5*y-.47]})).status)
      .toBe('succeeded');
    // Texture decoding is irrelevant here; retain all of the actual shipped nodes, bones, and clips.
    const data=readFileSync(new URL('../../public/assets/agent-robot.glb',import.meta.url));
    const gltf=await new GLTFLoader().register(()=>({name:'NoImages',loadTexture:()=>Promise.resolve(new THREE.Texture())}))
      .parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    const actor=world.store.get(actorId).object;
    actor.add(gltf.scene);
    actor.animations=gltf.animations;
    world.physics.setCharacterYaw(actorId,Math.PI);
    const display=actor.getObjectByName('AgentScapeRobotRoot');
    const original=display.position.toArray();
    const position=world.physics.getPosition(actorId);
    const rungs=Array.from({length:9},(_,i)=>{
      const rungY=.22+.215*i;
      return {id:'rung'+i,center:[.55,rungY,1.75+.5*rungY],halfWidth:.31,halfDepth:.0275};
    });
    const pose=createLadderPose({THREE,world,actorId});
    expect(pose.begin()).toBe(true);
    try {
      const sample={rungs,forward:[0,0,1],right:[-1,0,0],position,phase:y/1.94,rungIndex:2};
      const reached=pose.update(sample);
      expect(reached).toMatchObject({physicsContact:false,plantedHands:2,plantedFeet:2});
      expect(reached.limbs.every(limb=>limb.planted&&limb.error<=.002)).toBe(true);
      expect(world.physics.getPosition(actorId)).toEqual(position);
      expect(pose.update({...sample,position:[position[0],position[1]+.2,position[2]]}))
        .toMatchObject({reason:'physical-position-stale',plantedHands:0,plantedFeet:0});
      expect(pose.update({...sample,rungs:rungs.map(rung=>({...rung,center:[rung.center[0]+2,...rung.center.slice(1)]}))}))
        .toMatchObject({plantedHands:0,plantedFeet:0});
    } finally { pose.end(); }
    expect(display.position.toArray()).toEqual(original);
    expect(actor.animations).toBe(gltf.animations);
    expect(world.physics.getPosition(actorId)).toEqual(position);
  } finally { scene.close();world.dispose(); }
});
