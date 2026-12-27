import { expect,it } from 'vitest';
import * as THREE from 'three';
import { attachNativeScene } from '../../application/native-scene/NativeSceneHost.js';
import { createLoft } from '../../examples/rehearsal-loft/loft.js';
import { createLadderFixture } from '../../examples/rehearsal-loft/ladder-fixture.js';

it('sweeps the real ladder body into a dock without connecting the walking navmesh',async()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const loft=createLoft({THREE,scene}),fixture=createLadderFixture({THREE,scene});
  const host=await attachNativeScene({scene,camera,renderer:{render(){},extensions:{has:()=>false}},
    autoStart:false,staticMeshes:[...loft.staticMeshes,...fixture.staticMeshes]});
  const physics=host.world.physics;
  try {
    for(const {id,object,physics} of [fixture.ladder,...Object.values(fixture.blockers)])
      host.scene.native.bindComponent({id,object,physics});
    fixture.bind(physics);
    await host.scene.addModel({id:'actor',asset:'builtin://agent',position:loft.start});
    const ticks=n=>{for(let i=0;i<n;i++){host.scene.step();fixture.update(1/60);}};
    const route=()=>host.scene.previewNavigation({actor:'actor',position:fixture.ladder.exit});
    ticks(4);
    expect(fixture.readPlacement()).toBeNull();
    expect(await route()).toMatchObject({reachable:false,sameIsland:false});
    fixture.setBlocked('dock',true);ticks(4);
    const blocked=fixture.move('dock').catch(error=>error);
    ticks(400);
    expect(fixture.read().moving).toBe(false);
    expect(await blocked).toMatchObject({code:'LADDER_DOCK_BLOCKED',detail:{blockedBy:['ladder_dock_crate']}});
    expect(fixture.readPlacement()).toBeNull();
    fixture.setBlocked('dock',false);ticks(4);
    const mover=fixture.move('dock').catch(error=>error);
    ticks(450);
    expect(fixture.read().moving).toBe(false);
    expect(await mover).toMatchObject({locked:true,kind:'kinematic-collision-sweep',physicsVerified:true});
    const actual=physics.getPosition(fixture.ladder.id);
    for(let i=0;i<3;i++) expect(actual[i]).toBeCloseTo(fixture.ladder.dock[i],3);
    const placed=fixture.readPlacement();
    expect(placed.rungs).toHaveLength(7);
    expect(placed.rungs.map(r=>r.center[1])).toEqual([.28,.56,.84,1.12,1.4,1.68,1.9]);
    expect(await route()).toMatchObject({reachable:false,sameIsland:false});
    const original=physics.raycast;
    try {
      physics.raycast=()=>null;
      expect(()=>fixture.lockForClimb()).toThrow(/梯脚/);
    }finally{physics.raycast=original;}
    const release=fixture.lockForClimb();
    await expect(fixture.move('park')).rejects.toMatchObject({code:'LADDER_BUSY'});
    release();
    const transferProbe={physics:{colliders:[{shape:'capsule',radius:.23,halfHeight:.27}]}};
    const transfer=[.55,2.47,2.97];
    expect(physics.checkManifestPose(transferProbe,transfer)).toMatchObject({checked:true,clear:true});
    fixture.setBlocked('exit',true);ticks(4);
    expect(physics.checkManifestPose(transferProbe,transfer)).toMatchObject({
      checked:true,clear:false,blockedBy:['object:ladder_exit_crate:$root']
    });
    const exitBlock=physics.getPosition(fixture.blockers.exit.id);
    expect(exitBlock[0]).toBeCloseTo(.55,3);
    expect(exitBlock[2]).toBeCloseTo(2.97,3);
  }finally {await host.close();}
},12000);
