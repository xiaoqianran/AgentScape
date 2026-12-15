import { expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CrowdRenderer } from '../../modules/rendering/CrowdRenderer.js';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';
import { AnimationSystem } from '../../modules/world/runtime/systems/AnimationSystem.js';
import { LocomotionSystem } from '../../modules/world/runtime/systems/LocomotionSystem.js';
import { RenderingSystem } from '../../modules/world/runtime/systems/RenderingSystem.js';

it('batches only visible distant robots and restores originals after a failed draw', () => {
  const store = new ObjectStore(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60,1,.1,100);
  const wall = new THREE.Box3(new THREE.Vector3(-2,-2,-6), new THREE.Vector3(2,2,-5));
  const crowd = new CrowdRenderer(store, 10, { distance: 10, occluders:[wall] });
  for (const [id,x,z] of [['near',0,-3],['hidden',0,-20],['visible',10,-20],['behind',0,12]]) {
    const object = new THREE.Group();
    object.position.set(x,0,z);
    store.add(id, { object, assetId:'agent', manifest:{type:'agent'} });
    scene.add(object);
  }
  const draw = vi.fn(() => {
    expect(crowd.batch.count).toBe(1);
    expect(crowd.batch.parent).toBe(scene);
    expect(store.get('near').object.visible).toBe(true);
    expect(store.get('visible').object.visible).toBe(false);
    throw new Error('draw interrupted');
  });
  expect(() => RenderingSystem.prototype.renderWorld.call({ crowd, scene }, camera, draw)).toThrow('draw interrupted');
  expect(draw).toHaveBeenCalledOnce();
  expect(crowd.batch.parent).toBeNull();
  expect(scene.children.every(o => o.visible)).toBe(true);
  store.delete('visible');
  crowd.render(scene,camera,() => expect(crowd.batch.count).toBe(0));
  crowd.dispose();
});

it('accumulates animation time across changes in update cadence', () => {
  const store = new ObjectStore(), object = new THREE.Group();
  object.animations = [new THREE.AnimationClip('Idle', 10, [])];
  store.add('actor',{object});
  const animation = new AnimationSystem({store});
  const strides = new Map([['actor',4]]);
  for (let i = 0; i < 3; i++) animation.update(.1,null,strides);
  const mixer = animation.entries.get('actor').mixer;
  expect(mixer.time).toBe(0);
  animation.update(.1,null,strides);
  expect(mixer.time).toBeCloseTo(.4);
  animation.update(.1,null,strides);
  animation.update(.1);
  expect(mixer.time).toBeCloseTo(.6);
  animation.dispose();
});

it('matches exhaustive crowd avoidance for mixed scales, directions and speed limits', () => {
  const store = new ObjectStore(), physics = { getPosition:id => store.get(id).position };
  const movement = new LocomotionSystem({store,physics,navigation:{}});
  for (let i = 0; i < 512; i++) {
    const id = 'npc_' + i, position = [(i%32-16)*1.1,0,(Math.floor(i/32)-8)*1.1];
    store.add(id,{position, manifest:{type:'agent'}, physicsScale:i%5===0?2:1});
    const [x,y,z] = position;
    movement.tasks.set(id,{speed:1+i%3, v:i%3, path:[[x+10*Math.cos(i),y,z+10*Math.sin(i)]],step:0});
  }
  movement.rebuildAgentIndex();
  expect(movement.agentBuckets).toBeTruthy();
  const compare = () => Array.from(movement.agentPositions.values(), a =>
    movement.agentAvoidance(a.id,a.position,a.heading));
  const indexed = compare();
  expect(movement.crowdStats.candidates).toBeLessThan(512*512);
  movement.agentBuckets = null;
  expect(indexed).toEqual(compare());
});
