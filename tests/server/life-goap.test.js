import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initial,plan,advance} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {profileSchema} from '../../apps/life/domain/residents/ResidentPlanner.mjs';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';

const profile=profileSchema.parse({});
const shop={canWork:true,wage:12,price:8,balance:0,lampAvailable:true};
it('plans dependent purchases and invalidates stale plans',()=>{
  const route=(state,finance)=>plan(state,0,'street',finance,profile).agenda;
  expect(route(initial(),shop)).toEqual(['work_cafe','buy_lamp','place_lamp']);
  expect(route(initial(),{...shop,wage:2})).not.toContain('buy_lamp');
  expect(route(initial(),{...shop,lampAvailable:false})).not.toContain('buy_lamp');
  expect(route({...initial(),energy:20},shop)).toEqual(['home']);
  expect(route(initial(),{canPlace:true})).toEqual(['place_lamp']);
});

it('uses interests, mood and a daily social cooldown without rewarding failure',()=>{
  const social={...profile,music:20,sociability:65};
  const route=state=>plan(state,10,'street',null,social).choice;
  expect(route({...initial(),enjoyment:100})).toBe('meet_peer');
  expect(route({...initial(),enjoyment:0})).toBe('music_hall');
  const meet={source:'rule',action:'meet_peer'};
  const blocked=advance(initial(),0,meet,false);
  expect(blocked.bond).toBeUndefined();
  expect(route(blocked)).not.toBe('meet_peer');
  const success=advance(initial(),0,meet,true);
  expect(advance(success,60,meet,true).bond).toEqual(success.bond);
  expect(plan(success,60,'street',null,profile).view.actions).not.toContain('meet_peer');
  expect(profileSchema.safeParse({music:101}).success).toBe(false);
});

it('resumes after a saved pause, rechecks player ownership and verifies both actors',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-plan-')),principal={},playerPrincipal={},reader={};
  let minute=0;
  const open=(serve,maxSteps=6000)=>withResidentShiftHost({directory,principal,playerPrincipal,grants:new Map([[reader,'life_resident_b']]),
    maxSteps,worldId:'town',ownerId:'owner',now:()=>1700000000000+minute*60000,pollMs:86400000,
    autonomy:{policy:'goap',profile:{sociability:100,music:0}}},serve);
  try {
    await open(async h=>{
      await h.wake(principal);
      const v=h.observe(principal);
      expect(v.autonomy.agenda).toEqual(['buy_lamp','place_lamp']);
      await h.pause(principal,{epoch:v.epoch,paused:true});
    });
    minute=60;
    await open(async h=>{
      await h.wake(principal);
      const v=h.observe(principal);
      expect(v.autonomy.history).toHaveLength(1);
      const request=()=>({epoch:v.epoch,id:crypto.randomUUID(),expectedVersion:h.observe(playerPrincipal).playerVersion});
      expect((await h.coffee(playerPrincipal,request())).status).toBe('verified');
      expect((await h.buyLamp(playerPrincipal,request())).status).toBe('verified');
      await h.pause(principal,{epoch:v.epoch,paused:false});
      await h.wake(principal);
      const after=h.observe(principal);
      expect(after.autonomy).toMatchObject({balance:12,calls:0,bond:{affinity:10,meetings:1}});
      expect(after.autonomy.history.at(-1)).toMatchObject({action:'meet_peer',status:'verified'});
      expect(after.positions.life_resident_a[0]).toBeCloseTo(13.3,0);
      expect(after.positions.life_resident_b[0]).toBeCloseTo(14.7,0);
      expect(h.observe(playerPrincipal).autonomy).not.toHaveProperty('bond');
      expect(h.observe(reader)).not.toHaveProperty('autonomy');
    });
    minute=1440;
    await open(async h=>{
      const before=h.observe(principal);
      expect(before.autonomy.bond.meetings).toBe(1);
      await h.wake(principal);
      const after=h.observe(principal);
      expect(after.autonomy.history.at(-1)).toMatchObject({action:'meet_peer',status:'blocked'});
      expect(after.autonomy.bond).toEqual(before.autonomy.bond);
      expect(after.positions).toEqual(before.positions);
    },1);
  } finally {await rm(directory,{recursive:true,force:true});}
},30000);

it('weighs optional shifts against savings and live eligibility',()=>{
  const choose=finance=>plan(initial(),0,'street',{...shop,lampAvailable:false,...finance},{...profile,music:10,sociability:0}).choice;
  expect(choose({balance:0})).toBe('work_cafe');
  expect(choose({balance:100})).toBe('music_hall');
  expect(choose({balance:0,canWork:false})).not.toBe('work_cafe');
});
