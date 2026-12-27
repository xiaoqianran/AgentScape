import {describe, expect, it} from 'vitest';
import {Object3D} from 'three';
import {bindManagedHost} from '../../application/scene/ManagedHostBindings.js';
import {createMusicHallCamera} from '../../apps/life/domain/music/MusicHallCamera.js';

const wide = {position:[1,23,31],target:[0,0,0]};
const manual = {position:[-15,3,0],target:[-14,1,-1]};
function stage(initial = wide, savedDistrictPose) {
  const scene = {getLifecycleState:()=> 'ready'};
  const piano = new Object3D();
  piano.position.set(-14,0,-1.6);
  piano.rotation.y = Math.PI / 2;
  let pose = initial;
  const rig = {cameraState:()=>pose, applyCameraState:p=>{pose=p;}};
  bindManagedHost(scene,{events:{on:()=>()=>{}},store:new Map([['music_hall_piano',{object:piano}]]),rendering:rig});
  return {camera:createMusicHallCamera(scene,savedDistrictPose), rig};
}
describe('local music hall camera', () => {
  it('frames the transformed piano once, preserves orbit, restores the exact district view', () => {
    const {camera,rig} = stage();
    camera.setActive(false); expect(rig.cameraState()).toBe(wide);
    camera.setActive(true);
    expect(rig.cameraState().target[0]).toBeCloseTo(-14.16);
    expect(rig.cameraState().target[2]).toBeCloseTo(-1.6);
    expect(camera.districtPose).toEqual(wide);
    rig.applyCameraState(manual); camera.setActive(true);
    expect(rig.cameraState()).toBe(manual);
    camera.setActive(false);
    expect(rig.cameraState()).toStrictEqual(wide);
    expect(camera.districtPose).toBeNull();
  });
  it('keeps the restored concert camera and only uses the saved district view on exit', () => {
    const {camera,rig} = stage(manual,wide);
    camera.setActive(true); expect(rig.cameraState()).toBe(manual);
    camera.setActive(false); expect(rig.cameraState()).toEqual(wide);
    camera.setActive(true); expect(rig.cameraState()).not.toEqual(wide);
  });
  it('ignores invalid optional camera data without affecting a valid world', () => {
    const {camera,rig} = stage(wide,{position:[NaN,1,2],target:[0,0,0]});
    camera.setActive(true); camera.setActive(false);
    expect(rig.cameraState()).toEqual(wide);
  });
});
