import {describe, expect, it,vi} from 'vitest';
import * as THREE from 'three';
import {createGrandPianoGeometry} from '../../modules/rendering/geometry/GrandPiano.js';
import {bindManagedHost} from '../../application/scene/ManagedHostBindings.js';
import {createMusicHallCamera,automaticPianoDetail} from '../../apps/life/domain/music/MusicHallCamera.js';

const wide = {position:[1,23,31],target:[0,0,0]};
const manual = {position:[-15,3,0],target:[-14,1,-1]};
function stage(initial = wide, savedDistrictPose, piano = new THREE.Object3D(), onDetail) {
  const scene = {getLifecycleState:()=> 'ready'};
  piano.position.set(-14,0,-1.6);
  piano.rotation.y = Math.PI / 2;
  let pose = initial;
  const rig = {cameraState:()=>pose, applyCameraState:p=>{pose=p;}};
  bindManagedHost(scene,{events:{on:()=>()=>{}},store:new Map([['music_hall_piano',{object:piano}]]),rendering:rig});
  return {camera:createMusicHallCamera(scene,savedDistrictPose,onDetail), rig, piano};
}
describe('local music hall camera', () => {
  it('frames the transformed piano once, preserves orbit, restores the exact district view', () => {
    const {camera,rig,piano} = stage();
    camera.setActive(false); expect(rig.cameraState()).toBe(wide);
    camera.setActive(true);
    // Full original lid needs the wider/higher view. This fixture is rotated
    // by 90 degrees, so the local coordinates must transform with the piano.
    expect(rig.cameraState().position).toEqual([-11.55,2.22,-3.65].map(value=>expect.closeTo(value,10)));
    expect(rig.cameraState().target).toEqual([-14.23,.80,-1.6].map(value=>expect.closeTo(value,10)));
    expect(piano.position.toArray()).toStrictEqual([-14,0,-1.6]);
    expect(piano.rotation.y).toBe(Math.PI/2);
    expect(camera.districtPose).toEqual(wide);
    rig.applyCameraState(manual); camera.setActive(true);
    expect(rig.cameraState()).toBe(manual);
    camera.setActive(false);
    expect(rig.cameraState()).toStrictEqual(wide);
    expect(camera.districtPose).toBeNull();
    expect(piano.position.toArray()).toStrictEqual([-14,0,-1.6]);
    expect(piano.rotation.y).toBe(Math.PI/2);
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

describe('automatic piano quality',()=>{
  const renderer=name=>({backend:{gl:{getExtension:()=>({UNMASKED_RENDERER_WEBGL:1}),getParameter:()=>name}}});
  it('selects hardware only from the actual initialized renderer, not browser branding',()=>{
    expect(automaticPianoDetail(renderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 4060)'))).toBe(true);
    for(const name of ['ANGLE (Google, Vulkan SwiftShader Device)','llvmpipe (LLVM 20)','Microsoft Basic Render Driver','Google Inc.',''])expect(automaticPianoDetail(renderer(name)),name).toBe(false);
    expect(automaticPianoDetail(null)).toBe(false);
    expect(automaticPianoDetail({backend:{gl:{getExtension:()=>null}}})).toBe(false);
  });
});

it('releases the explicit high-quality view on departure and restores the same choice when arrival fails',async()=>{
  const view=createGrandPianoGeometry(THREE,{id:'quality-fixture'});
  const levels=[],signals=[];
  vi.stubGlobal('fetch',vi.fn((_url,{signal})=>new Promise((_resolve,reject)=>{
    signals.push(signal);
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  })));
  const {camera,rig}=stage(wide,undefined,view.object,level=>levels.push(level));
  try{
    camera.setQuality('high');camera.setActive(true);
    await vi.waitFor(()=>expect(signals).toHaveLength(1));
    camera.setActive(false);
    expect(signals[0].aborted).toBe(true);
    expect(levels.at(-1)).toBe('low');
    expect(rig.cameraState()).toBe(wide);
    // Failed navigation keeps the previous location; refresh re-enters it.
    camera.setActive(true);
    await vi.waitFor(()=>expect(signals).toHaveLength(2));
    expect(levels.at(-1)).toBe('loading');
    expect(signals[1].aborted).toBe(false);
  }finally{camera.setActive(false);view.disposeGeometry();vi.unstubAllGlobals();}
});
