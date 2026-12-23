import { setImmediate } from 'node:timers/promises';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { attachNativeScene } from '../../application/native-scene/NativeSceneHost.js';
import { createLoft } from '../../examples/rehearsal-loft/loft.js';
import { createLadderFixture } from '../../examples/rehearsal-loft/ladder-fixture.js';
import { planLadderRoute } from '../../examples/rehearsal-loft/ladder-route.js';
import { createLadderClimb } from '../../examples/rehearsal-loft/ladder-climb.js';

async function exercise({blocked=false,cancelled=false,fps=null,routed=false}={}) {
  const scene=new THREE.Scene();
  const loft=createLoft({THREE,scene});
  const fixture=createLadderFixture({THREE,scene}), ladder=fixture.ladder;
  let climb,release;
  const ticks=[];
  let frames=0;
  const host=await attachNativeScene({
    scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
    onFixedStep(dt,tick){
      ticks.push([tick,dt]);
      fixture.update(dt);
      climb?.update(dt);
    },
    autoStart:false,staticMeshes:[...loft.staticMeshes,...fixture.staticMeshes]
  });
  const actorId='performer';
  const route=()=>host.world.navigation.findPath(host.world.physics.getPosition(actorId),ladder.exit);
  climb=createLadderClimb({world:host.world,actorId,ladderId:ladder.id,readPlacement:fixture.readPlacement});
  async function step(frame) {
    if(fps)host.scene.frame(frames++*1000/fps);
    else host.scene.step();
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
    const second='understudy';
    if(routed){
      await host.scene.addModel({id:second,asset:'builtin://agent',position:[1.75,0,.75]});
      expect(await planLadderRoute(host.world,fixture,actorId,ladder.exit,{allowClimb:true}))
        .toMatchObject({reachable:false,legs:[]});
    }
    const docking=fixture.move('dock');
    if(fps){
      host.world.simulation.pause();
      const paused=fixture.read();
      for(let n=0;n<8;n++)host.scene.frame(frames++*1000/fps);
      expect(fixture.read()).toEqual(paused);
      host.world.simulation.play();
    }
    const dock=await drive(docking);
    expect(dock.value).toMatchObject({physicsVerified:true,locked:true});
    expect((await route()).reachable).toBe(false);
    if(blocked)fixture.setBlocked('exit',true);
    let revision;
    let secondInitial;
    if(routed){
      expect(await planLadderRoute(host.world,fixture,actorId,ladder.exit))
        .toMatchObject({reachable:false,legs:[],executionVerified:false});
      const old=await planLadderRoute(host.world,fixture,actorId,ladder.exit,{allowClimb:true});
      expect(old).toMatchObject({reachable:true,executionVerified:false,legs:[{kind:'walk'},{kind:'climb'}]});
      await drive(fixture.move('park'));
      expect(()=>fixture.lockForClimb(old.legs[1].dockRevision)).toThrowError(expect.objectContaining({code:'LADDER_ROUTE_STALE'}));
      await drive(fixture.move('dock'));
      expect(()=>fixture.lockForClimb(old.legs[1].dockRevision)).toThrowError(expect.objectContaining({code:'LADDER_ROUTE_STALE'}));
      const plan=await planLadderRoute(host.world,fixture,actorId,[.60,1.92,3.73],{allowClimb:true});
      const rival=await planLadderRoute(host.world,fixture,second,ladder.exit,{allowClimb:true});
      expect(plan).toMatchObject({reachable:true,legs:[{kind:'walk'},{kind:'climb'},{kind:'walk'}]});
      expect(rival).toMatchObject({reachable:true,legs:[{kind:'walk'},{kind:'climb'}]});
      revision=plan.legs[1].dockRevision;
      const previous=fixture.lockForClimb(revision);
      previous();
      release=fixture.lockForClimb(revision);
      previous(); // a duplicate completion must not free the new claim
      expect(()=>fixture.lockForClimb(rival.legs[1].dockRevision)).toThrowError(expect.objectContaining({code:'LADDER_BUSY'}));
      secondInitial=host.world.physics.getPosition(second);
    }else release=fixture.lockForClimb();
    expect(climb.available()).toBe(true);
    const abort=new AbortController();
    const climbing=climb.climb({signal:abort.signal});
    expect(await host.world.locomotion.navigate(actorId,ladder.approach)).toMatchObject({
      status:'cancelled',reason:'LOCOMOTION_RESERVED'
    });
    const result=await drive(climbing,()=>{
      if(cancelled && climb.read().position[1]>.75)abort.abort();
    });
    const state=climb.read();
    if(blocked || cancelled) {
      expect(result.error?.code).toBe(blocked?'LADDER_PATH_BLOCKED':'LADDER_CANCELLED');
      if(blocked)expect(result.error.details.stage).toBe('cross-edge');
      expect(state.state).toBe('needs-recovery');
      expect(state.last).toMatchObject({ok:false,walkOut:false,grounded:false,needsRecovery:true});
      expect(state.rungCount).toBe(blocked?7:2);
      expect(await host.world.locomotion.navigate(actorId,ladder.approach)).toMatchObject({
        status:'cancelled',reason:'LOCOMOTION_RESERVED'
      });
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
    if(routed){
      expect(host.world.physics.getPosition(second)).toEqual(secondInitial);
      expect(fixture.read()).toMatchObject({occupied:true,revision});
    }
    expect(ticks.length).toBe(host.scene.native.timeline.tick);
    expect(ticks.every(([tick,dt],i)=>tick===i+1&&dt===1/60)).toBe(true);
    const settled=climb.read().position;
    expect((await host.world.locomotion.navigate(actorId,settled)).status).toBe('arrived');
    return { dockSteps:dock.value.steps,rungs:state.last.rungs.map(({id,actorPoint})=>({id,actorPoint})),
      landing:state.last.landing,position:settled.map(v=>Math.round(v*1000)/1000) };
  } finally {
    climb.dispose(); release?.(); fixture.dispose(); host.close();
  }
}

describe('moving ladder to the disconnected rehearsal balcony',()=>{
  it('matches the headless traversal at 30, 60 and 120 render frames per second',async()=>{
    const manual=await exercise();
    for(const fps of [30,60,120])expect(await exercise({fps})).toEqual(manual);
  },30000);
  it('plans a directed edge, rejects a stale re-docked route and admits only one of two agents',()=>exercise({routed:true}),20000);
  it('rejects an obstructed top despite all rung checks, then recovers',()=>exercise({blocked:true,fps:30}),20000);
  it('cancels promptly at a partial height and can descend using the reversal path',()=>exercise({cancelled:true,fps:120}),20000);
});
