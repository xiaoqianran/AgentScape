import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createAvatarGrounding } from '../../apps/studio/ui/AvatarGrounding.js';

function fixture() {
  const parent=new THREE.Group();
  const model=new THREE.Group();
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(.5,1.7,.3));mesh.position.y=.85;model.add(mesh);
  const bones=new Map();
  for(const [i,name] of ['leftFoot','leftToes','rightFoot','rightToes'].entries()) {
    const bone=new THREE.Bone();bone.position.set(i<2?-.15:.15,.08,i%2?.12:0);model.add(bone);bones.set(name,bone);
  }
  return {parent,model,bones,vrm:{scene:model,humanoid:{getRawBoneNode:name=>bones.get(name)}}};
}
describe('avatar visual grounding',()=>{
  it('pins the lowest sole without moving the authoritative physics root',()=>{
    const f=fixture();const ground=createAvatarGrounding(f.vrm,f.parent);f.parent.position.set(10,4,-8);f.parent.rotation.y=1.2;
    for(const bone of f.bones.values())bone.position.y+=.5;
    expect(ground.update()).toBeCloseTo(0,6);expect(f.parent.position.toArray()).toEqual([10,4,-8]);expect(ground.pivot.position.y).toBeCloseTo(-.5,6);
    for(const bone of f.bones.values())bone.position.y-=.7;
    expect(ground.update()).toBeCloseTo(0,6);expect(ground.pivot.position.y).toBeCloseTo(.2,6);
  });
  it('rejects rigs without foot markers',()=>{const f=fixture();f.bones.clear();expect(()=>createAvatarGrounding(f.vrm,f.parent)).toThrow('Missing foot grounding');});
});
