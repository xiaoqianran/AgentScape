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