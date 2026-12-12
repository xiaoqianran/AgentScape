import { createRapierPhysicsSystem } from '../helpers/createRapierPhysicsSystem.js';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';
import { PhysicsSystem } from '../../modules/world/runtime/systems/PhysicsSystem.js';

const manifest={
  id:'cup-test',type:'cup',source:{kind:'builtin'},actions:['pickup','drop'],
  physics:{body:'dynamic',mass:.3,colliders:[{shape:'cylinder',halfHeight:.16,radius:.15,translation:[0,.16,0]}]}
};

async function setup(asset=manifest){
  const physics=createRapierPhysicsSystem(); await physics.init();
  const store=new ObjectStore();
  const object=new THREE.Group(); object.position.set(0,0,1); object.updateMatrixWorld(true);
  store.add('cup',{id:'cup',assetId:'cup-test',object,manifest:asset,state:{}});
  physics.addObject('cup',asset,object);
  physics.step(1/60,store);
  return {physics,store,object};
}

describe('PhysicsSystem carry primitives',()=>{
  it.each(['rapier', 'transform-only'])('applies held world poses under a rotated parent with %s', async (mode) => {
    const physics = mode === 'rapier' ? createRapierPhysicsSystem() : new PhysicsSystem({ backend: {
      hasCapability: () => false, init: async () => {}, createWorld: () => ({}), dispose: () => {},
    } });
    await physics.init();
    const parent = new THREE.Group();
    parent.position.set(3, 1, -2);
    parent.rotation.set(0.2, 0.8, -0.1);
    const object = new THREE.Group();
    parent.add(object);
    parent.updateMatrixWorld(true);
    physics.addObject('cup', manifest, object);
    const position = [1, 2, 3];
    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, -0.3, 0.2));
    try {
      expect(physics.setHeldPose('cup', position, rotation.toArray())).toBe(true);
      const actualPosition = object.getWorldPosition(new THREE.Vector3());
      const actualRotation = object.getWorldQuaternion(new THREE.Quaternion());
      expect(actualPosition.distanceTo(new THREE.Vector3(...position))).toBeLessThan(1e-6);
      expect(1 - Math.abs(actualRotation.dot(rotation))).toBeLessThan(1e-6);
      const bodyRotation = physics.getRotation('cup');
      expect(1 - Math.abs(new THREE.Quaternion(...bodyRotation).dot(rotation))).toBeLessThan(1e-6);
    } finally { physics.dispose(); }
  });
  it('blocks a carried box at a wall and checks the orientation of an offset box collider',async()=>{
    const box={...manifest,physics:{body:'dynamic',colliders:[{shape:'box',halfExtents:[.4,.15,.1],translation:[0,.2,0],rotation:[0,Math.SQRT1_2,0,Math.SQRT1_2]}]}};
    const {physics}=await setup(box);
    try {
      physics.addEnvironment([{shape:'box',halfExtents:[1,1,.05],translation:[0,1,0]}]);
      expect(physics.checkBodyMotion('cup',[0,0,-1],[0,0,0,1])).toMatchObject({clear:false,code:'CARRY_SWEEP_BLOCKED'});
      expect(physics.checkBodyPose('cup',[0,0,.3],[0,0,0,1])).toMatchObject({clear:false,code:'CARRY_TARGET_BLOCKED'});
      expect(physics.checkBodyPose('cup',[0,0,1],[0,0,0,1])).toEqual({clear:true});
    } finally { physics.dispose(); }
  });
  it('shape-casts a carried body and reports a physical wall before the target pose',async()=>{
    const {physics}=await setup();
    physics.addEnvironment([{shape:'box',halfExtents:[1,1,.08],translation:[0,1,0]}]);
    const result=physics.checkBodyMotion('cup',[0,0,-1],[0,0,0,1]);
    expect(result).toMatchObject({clear:false,code:'CARRY_SWEEP_BLOCKED',blockedBy:['$environment']});
    expect(result.toi).toBeGreaterThanOrEqual(0);
    expect(result.toi).toBeLessThanOrEqual(1);
    physics.dispose();
  });

  it('moves a held kinematic body with setHeldTarget and restores its original Dynamic type',async()=>{
    const {physics,store,object}=await setup();
    expect(physics.setHeld('cup',true)).toBe(true);
    expect(physics.setHeldTarget('cup',[1,.2,1],[0,0,0,1])).toBe(true);
    physics.step(1/60,store);
    expect(object.position.x).toBeCloseTo(1,5);
    expect(object.position.y).toBeCloseTo(.2,5);
    expect(object.position.z).toBeCloseTo(1,5);
    expect(physics.entries.get('cup').body.isKinematic()).toBe(true);
    physics.setHeld('cup',false);
    expect(physics.entries.get('cup').body.isDynamic()).toBe(true);
    const state=physics.getMotion('cup');
    expect(state).toMatchObject({sleeping:expect.any(Boolean),linearSpeed:expect.any(Number),angularSpeed:expect.any(Number)});
    expect(state.linearSpeed).toBeGreaterThanOrEqual(0);
    physics.dispose();
  });

  it('checks a carried body target pose without conflating endpoint occupancy with path sweep',async()=>{
    const {physics}=await setup();
    physics.addEnvironment([{shape:'box',halfExtents:[.3,.4,.3],translation:[1,.4,1]}]);
    expect(physics.checkBodyPose('cup',[0,0,1],[0,0,0,1])).toEqual({clear:true});
    expect(physics.checkBodyPose('cup',[1,0,1],[0,0,0,1])).toMatchObject({
      clear:false,code:'CARRY_TARGET_BLOCKED',blockedBy:['$environment']
    });
    physics.dispose();
  });

});

it('freezes dynamic bodies across simulation and editor moves, then resumes gravity',async()=>{
  const {physics,store,object}=await setup();
  try{
    object.position.y=3;
    physics.syncTransform('cup',object);
    expect(physics.setFrozen('cup',true)).toBe(true);
    physics.beginTransform('cup');
    object.position.y=4;
    physics.syncTransform('cup',object);
    physics.endTransform('cup');
    for(let i=0;i<30;i++)physics.step(1/60,store);
    expect(object.position.y).toBeCloseTo(4,5);
    expect(physics.setFrozen('cup',false)).toBe(true);
    for(let i=0;i<15;i++)physics.step(1/60,store);
    expect(object.position.y).toBeLessThan(3.9);
    physics.setHeld('cup',true);
    expect(physics.setFrozen('cup',true)).toBe(false);
  }finally{physics.dispose();}
});
