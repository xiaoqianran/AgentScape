import {setImmediate} from 'node:timers/promises';
import * as THREE from 'three';
import {describe,it,expect,vi} from 'vitest';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createFreightLift} from '../../examples/freight-lift/lift.js';

async function exercise({blocked=false,fps=null,cancel=false,replaceActor=false}={}) {
  const scene=new THREE.Scene(), lift=createFreightLift({THREE,scene});
  const host=await attachNativeScene({scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
    autoStart:false,staticMeshes:lift.staticMeshes,onFixedStep:lift.update});
  let frames=0;
  const step=()=>fps?host.scene.frame(frames++*1000/fps):host.scene.step();
  const pulse=async i=>{step();if(i%12===0)await setImmediate();else await Promise.resolve();};
  async function invoke(name,afterTick) {
    const job=host.scene.interact({action:'invoke',actor:'porter',target:lift.liftId,name});
    for(let i=0;i<4500&&host.scene.getJob(job.id).status==='running';i++) {
      await pulse(i);const sideEffect=afterTick?.(job);if(sideEffect)await sideEffect;
    }
    const settled=host.scene.getJob(job.id);
    expect(settled.status,JSON.stringify(lift.read())).not.toBe('running');
    return await host.scene.waitJob(job.id);
  }
  try {
    lift.install(host);lift.setBlocked(blocked);
    await host.scene.addModel({id:'porter',asset:'builtin://agent',position:lift.start});
    await host.scene.addModel({id:'assistant',asset:'builtin://agent',position:lift.rival});
    for(let i=0;host.world.simulation.tick<60&&i<150;i++)await pulse(i);
    const phys=host.world.physics;
    const rival=phys.getPosition('assistant');
    expect(phys.raycast([-.925,2.56,2.9],[-.925,2.56,1.7])?.id).toBe('freight_upper_gate');
    expect((await host.world.navigation.findPath(phys.getPosition('porter'),lift.target)).reachable).toBe(false);
    let competed=false,closedGate=false,replacement=null;
    const result=await invoke('deliver',job=>{
      const read=lift.read();
      if(!competed&&read.owner==='porter'){
        expect(()=>lift.begin('assistant')).toThrowError(expect.objectContaining({code:'LIFT_OCCUPIED'}));
        competed=true;
      }
      if(read.phase==='up'&&read.lift[1]>.28&&!closedGate) {
        const hit=phys.raycast([.80,.69,-.54],[.80,.69,.36]);
        expect(hit?.id).toBe('freight_lower_gate');closedGate=true;
      }
      if(cancel&&read.phase==='up'&&read.lift?.[1]>.48)host.scene.cancelJob(job.id);
      if(replaceActor&&!replacement&&read.phase==='up'&&read.lift?.[1]>.48)return (async()=>{
        // Trusted fixture mutation, not a Scene UI action during an occupied job.
        const old=host.world.store.get('porter');
        host.world.remove('porter');
        if(replaceActor==='removed')expect(host.world.store.has('porter')).toBe(false);
        else {
          await host.world.spawn(old.assetId,{id:'porter',position:lift.start});
          expect(host.world.store.get('porter')).not.toBe(old);
        }
        replacement={deck:read.lift[1],cancel:vi.spyOn(phys,'cancelCharacterMovement')};
      })();
    });
    expect(competed).toBe(true);
    expect(closedGate).toBe(true);
    expect(phys.getPosition('assistant')).toEqual(rival);
    const state=lift.read(), report=state.last;
    const info=JSON.stringify({status:result.status,code:report?.code,phase:report?.phase,result:result.result?.diagnostics,position:report?.position,cargo:report?.cargo,platform:report?.platform,detail:report?.detail,trace:report?.trace.slice(-4)});
    if(replaceActor){
      expect(replacement).not.toBeNull();
      expect(result.status).toBe('failed');
      expect(result.result.verification.status).not.toBe('verified');
      expect(state).toMatchObject({state:'needs-reset',owner:null,phase:null});
      expect(state.lift[1]).toBeCloseTo(replacement.deck,2);
      if(replaceActor==='removed')expect(host.world.store.has('porter')).toBe(false);
      else expect(phys.getPosition('porter')[1]).toBeLessThan(.15);
      expect(replacement.cancel).not.toHaveBeenCalledWith('porter');
      expect(()=>lift.begin('porter')).toThrowError(expect.objectContaining({code:'LIFT_NOT_READY'}));
      expect(()=>lift.begin('porter',{recovering:true})).toThrowError(expect.objectContaining({code:'LIFT_NOT_READY'}));
      expect(()=>lift.serialize()).toThrowError(expect.objectContaining({code:'FREIGHT_SAVE_AT_DOCK_REQUIRED'}));
      expect(()=>lift.setBlocked(true)).toThrowError(expect.objectContaining({code:'LIFT_FIXTURE_BUSY'}));
      replacement.cancel.mockRestore();
    }else if(blocked||cancel){
      expect(state.state,info).toBe('needs-recovery');
      expect(result.status,info).toBe(blocked?'failed':'cancelled');
      expect(result.result.verification.status).not.toBe('verified');
      expect(report).toMatchObject({ok:false,code:blocked?'LIFT_EXIT_BLOCKED':'LIFT_CANCELLED'});
      expect(await host.world.locomotion.navigate('porter',lift.start)).toMatchObject({reason:'LOCOMOTION_RESERVED'});
      expect(()=>lift.begin('assistant',{recovering:true})).toThrowError(expect.objectContaining({code:'LIFT_NOT_READY'}));
      let staleCancel=false;
      const recovery=await invoke('recover',()=>{
        if(staleCancel||lift.read().phase!=='down')return;
        staleCancel=true;
        // A completion/cancel belonging to the transport cannot free or
        // finish the new task now using the same retained actor lease.
        host.scene.cancelJob(result.id);
        expect(lift.read()).toMatchObject({owner:'porter',phase:'down'});
      });
      expect(staleCancel).toBe(true);
      expect(recovery.status,JSON.stringify(lift.read())).toBe('succeeded');
      expect(recovery.result.verification.status).toBe('verified');
      expect(lift.read()).toMatchObject({state:'lower',owner:null,last:{recovered:true}});
      expect(phys.getPosition('porter')[1]).toBeLessThan(.11);
      expect(phys.getPosition(lift.cargoId)[1]).toBeLessThan(.28);
      expect(phys.raycast([-.925,2.56,2.9],[-.925,2.56,1.7])?.id).toBe('freight_upper_gate');
    }else{
      expect(result.status,info).toBe('succeeded');
      expect(result.result.verification.status).toBe('verified');
      expect(state).toMatchObject({state:'upper',owner:null,last:{ok:true,recovered:false}});
      expect(report.cargoContacts).toBeGreaterThan(70);
      expect(report.pushes).toBeGreaterThan(10);
      expect(report.position[1]).toBeCloseTo(1.82,1);
      expect(report.cargo[2]).toBeGreaterThan(3.16);
      expect(report.trace.filter(t=>t.phase==='up'&&t.actor[1]>.25&&t.actor[1]<1.7).length).toBeGreaterThan(7);
      expect(report.trace.every(t=>t.phase!=='up'||Math.abs(t.cargo[1]-t.platform[1]-.28)<.055)).toBe(true);
    }
    return report;
  } finally {lift.dispose();host.close();}
}

describe('freight lift in its own native workshop',()=>{
  it('pushes the dynamic box onto the platform, lifts and unloads in all timing modes',async()=>{
    const headless=await exercise();
    for(const fps of [30,60,120]){
      const result=await exercise({fps});
      expect(result.position[1]).toBeCloseTo(headless.position[1],2);
      expect(result.cargo[2]).toBeCloseTo(headless.cargo[2],1);
    }
  },20000);
  it('does not report delivery through an upper blocker and recovers with the box',()=>exercise({blocked:true,fps:30}),20000);
  it('retains occupancy after a mid-travel cancellation until the original rider recovers',()=>exercise({cancel:true,fps:120}),20000);
  it.each(['replaced','removed'])('marks a deck stranded by a %s actor as unsafe instead of saving it as lower',replaceActor=>exercise({replaceActor}),20000);
});
