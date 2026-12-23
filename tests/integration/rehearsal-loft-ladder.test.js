import { setImmediate } from 'node:timers/promises';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { attachNativeScene } from '../../application/native-scene/NativeSceneHost.js';
import { createLoft } from '../../examples/rehearsal-loft/loft.js';
import { createLadderFixture } from '../../examples/rehearsal-loft/ladder-fixture.js';
import { createLadderClimb } from '../../examples/rehearsal-loft/ladder-climb.js';

async function exercise({blocked=false,cancelled=false}={}) {
  const scene=new THREE.Scene();
  const loft=createLoft({THREE,scene});
  const fixture=createLadderFixture({THREE,scene}), ladder=fixture.ladder;
  const host=await attachNativeScene({
    scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
    autoStart:false,staticMeshes:[...loft.staticMeshes,...fixture.staticMeshes]
  });
  const actorId='performer';
  const route=()=>host.world.navigation.findPath(host.world.physics.getPosition(actorId),ladder.exit);
  const climb=createLadderClimb({world:host.world,actorId,ladderId:ladder.id,readPlacement:fixture.readPlacement});
  async function step(frame) {
    host.scene.step();
    fixture.update(1/60);
    climb.update(1/60);
    if(frame%12===0)await setImmediate();
    else await Promise.resolve();
  }
  async function drive(promise,onFrame) {
    let done;
    promise.then(value=>{done={value};},error=>{done={error};});
    for(let frame=0;frame<1800&&!done;frame+=1) {
      await step(frame);
      onFrame?.();
    }
    expect(done,'fixed-step budget').toBeDefined();
    return done;
  }
  try {
    for(const item of [ladder,...Object.values(fixture.blockers)]) {
      host.scene.native.bindComponent({id:item.id,object:item.object,physics:item.physics});
    }
    fixture.bind(host.world.physics);
    await host.scene.addModel({id:actorId,asset:'builtin://agent',position:ladder.approach});
    for(let frame=0;frame<30;frame+=1)await step(frame);
    expect((await route()).reachable).toBe(false);
    expect(climb.available()).toBe(false);
    const dock=await drive(fixture.move('dock'));
    expect(dock.value).toMatchObject({physicsVerified:true,locked:true});
    expect((await route()).reachable).toBe(false);
    if(blocked)fixture.setBlocked('exit',true);
    fixture.lockForClimb();
    expect(climb.available()).toBe(true);
    const abort=new AbortController();
    const result=await drive(climb.climb({signal:abort.signal}),()=>{
      if(cancelled && climb.read().position[1]>.75)abort.abort();
    });
    const state=climb.read();
    if(blocked || cancelled) {
      expect(result.error?.code).toBe(blocked?'LADDER_PATH_BLOCKED':'LADDER_CANCELLED');
      if(blocked)expect(result.error.details.stage).toBe('cross-edge');
      expect(state.state).toBe('needs-recovery');
      expect(state.last).toMatchObject({ok:false,walkOut:false,grounded:false,needsRecovery:true});
      expect(state.rungCount).toBe(blocked?7:2);
      const recovery=await drive(climb.recover());
      expect(recovery.value).toMatchObject({ok:true,recovered:true,grounded:true,walkOut:false});
      expect(recovery.value.position[1]).toBeLessThan(.08);
      expect(recovery.value.maxStep).toBeLessThan(.095);
    } else {
      expect(result.value).toMatchObject({ok:true,walkOut:true,grounded:true,graspVerified:false,
        landing:{evidence:'solver-ground-ray'}});
      expect(result.value.rungs.map(r=>r.id)).toEqual(ladder.rungs.map(r=>r.id));
      expect(result.value.position[1]).toBeCloseTo(1.94,2);
      expect(result.value.position[2]).toBeGreaterThan(3.1);
      expect(result.value.maxStep).toBeLessThan(.095);
      expect(result.value.trajectory.length).toBeGreaterThan(20);
    }
  } finally {
    climb.dispose(); fixture.releaseClimb(); host.close();
  }
}

describe('moving ladder to the disconnected rehearsal balcony',()=>{
  it('docks, traces real rung colliders, lands and walks out',()=>exercise(),20000);
  it('rejects an obstructed top despite all rung checks, then recovers',()=>exercise({blocked:true}),20000);
  it('cancels promptly at a partial height and can descend using the reversal path',()=>exercise({cancelled:true}),20000);
});
