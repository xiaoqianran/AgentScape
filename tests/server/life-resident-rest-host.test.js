import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {residentRestFixtures} from '../../apps/life/domain/residents/ResidentRest.mjs';
import {residentIds} from '../../apps/life/district.js';
import {actionEffects} from '../../apps/life/districtActivities.js';
import {advance,initial} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {prepare} from '../../apps/life/domain/residents/ResidentPair.mjs';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {lifeEconomyCodec} from '../../apps/life/domain/economy/LifeEconomy.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';

const chooseRest=async view=>({actionId:view.actions.includes('rest')?'rest':view.actions.includes('home')?'home':view.actions[0]});
for(const mode of ['sit','lie','denied'])it('authenticated Life resident selects '+mode+' rest using only explicit grants',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-rest-host-')),principal={};
  let now=Date.now(),proof,energy,afterRest=false;
  const definition=residentRestFixtures().find(d=>d.mode===(mode==='denied'?'sit':mode));
  const options={directory,principal,worldId:'town',ownerId:'owner',now:()=>now,pollMs:999999,
    autonomy:{policy:view=>afterRest?{actionId:view.actions.includes('wait')?'wait':view.actions[0]}:chooseRest(view),rest:{definitions:[definition],authorize:({actorId,targetId,mode:requested})=>
      mode!=='denied'&&actorId===residentIds[0]&&targetId===definition.id&&requested===mode}}};
  try{
    await withResidentShiftHost(options,async h=>{
      let rest,before;
      for(let i=0;i<10&&!rest;i++){
        before=h.observe(principal).autonomy.energy;await h.wake(principal);now+=3600000;
        rest=h.observe(principal).autonomy.history.find(e=>e.action==='rest');
      }
      expect(rest,JSON.stringify(h.observe(principal).autonomy.history)).toBeDefined();
      if(mode==='denied'){
        expect(rest).toMatchObject({status:'blocked'});
        expect(rest.rest).toBeUndefined();
        expect(h.observe(principal).autonomy.energy).toBe(before);
      }else{
        expect(rest).toMatchObject({status:'verified',source:'model',rest:{targetId:definition.id,mode,exit:'standing',
          entry:mode==='lie'?'lying':'seated',kind:'kinematic-supported-posture',physicsVerified:false,loadBearingVerified:false}});
        expect(rest.rest.jobs).toHaveLength(3);
        expect(rest.rest.points.some(p=>p.bone==='hips'&&p.supportId===definition.id)).toBe(true);
        proof=rest.rest;
        energy=h.observe(principal).autonomy.energy;
        expect(energy).toBe(Math.min(100,before+40));
        // Real evidence is credited at advance, not a later waypoint-based plan.
        const committed=advance({...initial(),energy:20},rest.minute,{action:'rest',source:'rule',rest:proof},true);
        expect(committed.energy).toBe(60);
        for(const requireRestProof of [true,false])for(const location of ['street','home'])
          expect(prepare(committed,{},rest.minute+60,location,undefined,{requireRestProof}).state.energy).toBe(60);
      }
    });
    afterRest=true;
    // Cold reopen also when the feature is subsequently disabled; old proof
    // must never be credited again by the timer-only legacy branch.
    const reopened=mode==='lie'?{...options,autonomy:{policy:options.autonomy.policy}}:options;
    await withResidentShiftHost(reopened,async h=>{
      const rest=h.observe(principal).autonomy.history.find(e=>e.action==='rest');
      expect(rest.rest).toEqual(proof);
      if(!proof)return;
      expect(h.observe(principal).autonomy.energy).toBe(energy);
      await h.wake(principal);
      const state=h.observe(principal).autonomy,next=state.history.at(-1);
      expect(next.minute).toBeGreaterThan(rest.minute);
      expect(next.action).not.toBe('rest');
      expect(state.energy).toBe(Math.max(0,energy-(next.status==='verified'?(actionEffects[next.action]?.energy??12):0)));
    });
  }finally{await rm(directory,{recursive:true,force:true});}
},60000);

it('does not credit legacy timer-only rest or recreate missing supports on an existing save',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-rest-legacy-')),principal={};
  let now=Date.now(),energy;
  const options={directory,principal,worldId:'town',ownerId:'owner',now:()=>now,pollMs:999999,
    autonomy:{policy:chooseRest}};
  try{
    await withResidentShiftHost(options,async h=>{
      for(let i=0;i<10;i++){
        await h.wake(principal);now+=3600000;
        const state=h.observe(principal).autonomy;
        if(state.history.at(-1)?.action==='rest'&&state.history.at(-1)?.status==='verified'){
          expect(state.history.at(-1).rest).toBeUndefined();energy=state.energy;break;
        }
      }
      expect(energy).toBeTypeOf('number');
    });
    await withResidentShiftHost({...options,autonomy:{...options.autonomy,rest:{
      definitions:residentRestFixtures(),authorize:()=>true}}},async h=>{
      await h.wake(principal);
      const state=h.observe(principal).autonomy;
      expect(state.history.at(-1)).toMatchObject({action:'rest',status:'blocked'});
      expect(state.history.at(-1).rest).toBeUndefined();
      expect(state.energy).toBe(energy);
    });
  }finally{await rm(directory,{recursive:true,force:true});}
},60000);


// Both optional supports must compose with the ordinary district's actual
// commerce route and the stationary player, not require an empty test room.
it.each(['sit','lie'])('keeps both supports usable and the home carrying route clear (%s)',async mode=>{
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'life-rest-composed-')),principal={};
  const worldId='composed-town',ownerId='owner',definitions=residentRestFixtures();
  let minute=0,action,prior;
  const options={directory,principal,worldId,ownerId,now:()=>1700000000000+minute*60000,pollMs:999999,
    autonomy:{policy:view=>({actionId:action}),rest:{definitions,authorize:({actorId,targetId,mode:requested})=>
      actorId===residentIds[0]&&definitions.some(d=>d.id===targetId&&d.mode===requested)}}};
  const route=mode==='sit'?[[0,'home'],[60,'rest']]:
    [[0,'work_cafe'],[60,'buy_lamp'],[1440,'place_lamp'],[1500,'home'],[1560,'rest']];
  try{
    for(const [at,next] of route){
      minute=at;action=next;
      await withResidentShiftHost(options,async host=>{
        const before=host.observe(principal).autonomy;
        if(prior){
          expect(before.history).toEqual(prior.history);
          expect(before.balance).toBe(prior.balance);
          expect(before.energy).toBe(prior.energy);
        }
        await host.wake(principal);prior=host.observe(principal).autonomy;
        const event=prior.history.at(-1);
        expect(event).toMatchObject({minute:at,action:next,status:'verified'});
        if(next==='rest'){
          expect(event.rest).toMatchObject({mode,targetId:mode==='sit'?'rest_seat':'rest_bed',
            entry:mode==='sit'?'seated':'lying',exit:'standing',physicsVerified:false,loadBearingVerified:false});
          expect(event.rest.jobs).toHaveLength(3);
          expect(event.rest.points).toHaveLength(mode==='sit'?3:6);
          expect(prior.energy).toBe(Math.min(100,before.energy+40));
        }
      });
    }
    const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId,actorId:ownerId,maxBytes:1048576});
    const saved=await disk.read(),scene=await openScenePackage(saved.bundle,{extensionCodecs:[lifeEconomyCodec]});
    try{
      expect(saved.autonomy.history).toEqual(prior.history);
      for(const definition of definitions){
        const actual=scene.inspectPhysics({id:definition.id}).position;
        actual.forEach((value,index)=>expect(value).toBeCloseTo(definition.position[index],5));
      }
      if(mode==='lie'){
        expect(prior).toMatchObject({lampOwned:true,lampInstalled:true,balance:4});
        expect(prior.ledger.map(r=>({kind:r.kind,amount:r.amount}))).toEqual([{kind:'wage',amount:12},{kind:'purchase',amount:8}]);
        expect(scene.verify([{id:'lamp',kind:'relation-exists',subject:'shop_lamp',predicate:'ON',object:'home_desk'}]).verification.status).toBe('verified');
      }
    }finally{scene.close();}
  }finally{await rm(directory,{recursive:true,force:true});}
},60000);

it('does not relocate a previously authored support when the example layout changes',async()=>{
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'life-rest-authored-')),principal={};
  const worldId='authored-town',ownerId='owner',definitions=residentRestFixtures(),old=[-5.95,0,.9];
  const original=structuredClone(definitions);original.find(d=>d.mode==='sit').position=old;
  const open=defs=>withResidentShiftHost({directory,principal,worldId,ownerId,now:()=>1700000000000,pollMs:999999,
    autonomy:{rest:{definitions:defs,authorize:()=>true}}},()=>{});
  try{
    await open(original);await open(definitions);
    const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId,actorId:ownerId,maxBytes:1048576});
    const scene=await openScenePackage((await disk.read()).bundle,{extensionCodecs:[lifeEconomyCodec]});
    try{scene.inspectPhysics({id:'rest_seat'}).position.forEach((value,index)=>expect(value).toBeCloseTo(old[index],5));}
    finally{scene.close();}
  }finally{await rm(directory,{recursive:true,force:true});}
},30000);
