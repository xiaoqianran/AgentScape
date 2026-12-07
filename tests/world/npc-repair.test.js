import {describe,it,expect,vi} from 'vitest';
import {WorldNpcSystem,npcStateSchema} from '../../modules/world/runtime/WorldNpcSystem.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {npcRepairProposalSchema,reviewNpcRepairChoice,MAX_NPC_REPAIRS,AUTO_RECOVERY_INTERVAL,AUTO_RECOVERY_NAV_LIMIT} from '../../modules/world/runtime/NpcRepair.js';
import {compileNpcRepair} from '../../apps/agent-host/NpcPlanCompiler.js';
import {initMission} from '../../modules/world/runtime/NpcMission.js';

function fixture({team=false,visit=false}={}){
 const store=new ObjectStore();
 const actor=()=>({manifest:{type:'agent',actions:['navigate']},active:true,state:{}});
 store.add('leader',actor());store.add('worker',actor());store.add('signal',{manifest:{type:'prop'},active:true,state:{}});
 const poses=new Map([['leader',[-6,0,0]],['worker',[-6,0,0]],['signal',[3,0,0]]]);
 const world={store,ready:true,assertWritable(){},physics:{getPosition:id=>poses.get(id)},
   agents:{assertAvailable:vi.fn()},locomotion:{isBusy:vi.fn(()=>false),cancelOwned:vi.fn()},
   interactions:{heldByAgent:vi.fn(()=>null)},navigation:{findPath:vi.fn(async()=>({reachable:true,cost:2})),isRouteCurrent:vi.fn(()=>true)}};
 const npcs=new WorldNpcSystem(world);
 const mission={kind:'mission',goals:[{id:'done',kind:'visit',destinations:[[-6,0,0]]},
   visit?{id:'failed',kind:'visit',destinations:[[3,0,0]],dependsOn:['done']}:
     {id:'failed',kind:'observe',targetId:'signal',maxAttempts:1,dependsOn:['done']}]};
 const goal=team?{kind:'team',tasks:[{id:'scout',candidates:['worker'],mission}]}:mission;
 npcs.command({operation:'set',actorId:'leader',config:{goal,radius:3}});
 const state=()=>store.get('leader').npc;
 const spec=team?state().config.goal.tasks[0].mission:state().config.goal;
 const progress=initMission(spec);
 progress[0].evidence={kind:'visit',destinationIndex:0,position:[-6,0,0]};
 progress[1].failedAttempts=1;progress[1].lastFailure=visit?'unreachable':'not-visible';
 if(visit)progress[1].triedDestinations=[0];
 if(team){
   const entry=state().teamProgress.tasks[0];entry.attempts=[{actorId:'worker',reason:'mission-failed'}];
   entry.lastFailedAssignment={actorId:'worker',progress};entry.failure='no-candidates';
 }else state().missionProgress=progress;
 const context=()=>npcs.command({operation:'repair-context',actorId:'leader'});
 const propose=async()=>{const c=await context();return reviewNpcRepairChoice(c,{candidateId:c.candidates[0].id,reason:'Approach'}).proposal;};
 const preview=proposal=>npcs.command({operation:'preview-repair',actorId:'leader',proposal});
 const apply=proposal=>npcs.command({operation:'apply-repair',actorId:'leader',proposal});
 return {world,npcs,state,context,propose,preview,apply,poses};
}

describe('incremental repair invariants',()=>{
 it('never changes the original endpoint or perception settings and archives only the failed retry',async()=>{
   const f=fixture({visit:true}),before=structuredClone(f.state()),proposal=await f.propose();
   const draft=await f.preview(proposal);
   expect(f.state()).toEqual(before);
   expect(draft.goal.goals[1]).toEqual({...before.config.goal.goals[1],dependsOn:['done',draft.history.waypointId]});
   await f.apply(proposal);
   expect(f.state().missionProgress[0]).toEqual(before.missionProgress[0]);
   expect(f.state().config.radius).toBe(before.config.radius);
   expect(f.state().repairHistory[0].previous).toEqual(before.missionProgress[1]);
   expect(f.state().missionProgress[1]).toMatchObject({failedAttempts:0,evidence:null,triedDestinations:[]});
   expect(npcStateSchema.safeParse(f.state()).success).toBe(true);
   await expect(f.apply(proposal)).rejects.toThrow();
   const forged=structuredClone(f.state());forged.repairHistory[0].position=[99,0,99];
   expect(npcStateSchema.safeParse(forged).success).toBe(false);
 });
 it('cannot choose a different actor, goal, arbitrary position, or mutate a completed plan',async()=>{
   const f=fixture(),p=await f.propose(),before=structuredClone(f.state());
   for(const proposal of [{...p,workerId:'worker'},{...p,goalId:'done'},{...p,position:[99,0,99]},{...p,repairCount:1}]){
     await expect(f.apply(proposal)).rejects.toThrow();
     expect(f.state()).toEqual(before);
   }
   expect(npcRepairProposalSchema.safeParse({...p,goal:{kind:'mission'}}).success).toBe(false);
   f.state().missionProgress[1]={id:'failed',failedAttempts:0,triedDestinations:[],lastFailure:null,evidence:{kind:'observe',targetId:'signal',position:[3,0,0]}};
   await expect(f.context()).rejects.toThrow('NPC_REPAIR_NO_SAFE_FAILURE');
 });
 it('fails closed on held cargo, current manual action, reservations and changed geometry',async()=>{
   const f=fixture(),p=await f.propose(),before=structuredClone(f.state());
   f.world.interactions.heldByAgent.mockReturnValue('cargo');
   await expect(f.apply(p)).rejects.toThrow('NPC_REPAIR_NO_SAFE_FAILURE');
   f.world.interactions.heldByAgent.mockReturnValue(null);
   f.world.locomotion.isBusy.mockReturnValue(true);
   await expect(f.apply(p)).rejects.toThrow('NPC_REPAIR_NO_SAFE_FAILURE');
   f.world.locomotion.isBusy.mockReturnValue(false);
   f.world.agents.assertAvailable.mockImplementation(()=>{throw Error('RESERVED');});
   await expect(f.apply(p)).rejects.toThrow('NPC_REPAIR_NO_SAFE_FAILURE');
   f.world.agents.assertAvailable.mockReset();
   f.poses.set('signal',[9,0,9]);
   await expect(f.apply(p)).rejects.toThrow('NPC_REPAIR_WAYPOINT_UNAVAILABLE');
   expect(f.state()).toEqual(before);
 });
 it('does not revive removed target identities in a failed team after ID reuse',async()=>{
   const f=fixture({team:true}),p=await f.propose();
   f.npcs.forget('signal');f.world.store.delete('signal');f.world.store.add('signal',{manifest:{type:'prop'},active:true});
   expect(f.state().teamProgress.tasks[0].failure).toBe('target-removed');
   await expect(f.apply(p)).rejects.toThrow('NPC_REPAIR_NO_SAFE_FAILURE');
   expect(npcStateSchema.safeParse(f.state()).success).toBe(true);
 });
 it('does not repair an unreachable original endpoint when only a helper point is reachable',async()=>{
   const f=fixture({visit:true});
   f.world.navigation.findPath.mockImplementation(async(_a,b)=>({reachable:b[0]!==3||b[2]!==0,cost:2}));
   expect((await f.context()).candidates).toEqual([]);
 });
 it('enforces a bounded recovery history and never reopens side-effect failures',async()=>{
   const f=fixture();const p=await f.propose();
   await f.apply(p);
   // Mark each new helper exhausted, exercise the same mechanism three times.
   for(let i=1;i<MAX_NPC_REPAIRS;i++){
     const state=f.state(),helper=state.missionProgress.at(-1);
     helper.failedAttempts=1;helper.triedDestinations=[0];helper.lastFailure='unreachable';
     const proposal=await f.propose();await f.apply(proposal);
   }
   expect(f.state().repairHistory).toHaveLength(MAX_NPC_REPAIRS);
   await expect(f.context()).rejects.toThrow('NPC_REPAIR_LIMIT');
   const side=fixture();
   side.state().config.goal.goals[1]={id:'failed',kind:'actuate',targetId:'signal',action:'deploy',maxAttempts:1,dependsOn:['done']};
   side.state().missionProgress[1].lastFailure='action-unverified';
   await expect(side.context()).rejects.toThrow('NPC_REPAIR_NO_SAFE_FAILURE');
 });
 it('only accepts a model choice from the grounded candidate list and avoids calls if none are available',async()=>{
   const f=fixture(),context=await f.context(),input={runId:'repair-test-123',context};
   const configuration={baseUrl:'https://example.invalid/v1',apiKey:'fixture',modelId:'fixture'};
   const response=content=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]}));
   const request=vi.fn(async(_url,opts)=>{
     expect(JSON.parse(opts.body).tools).toBeUndefined();
     return response({candidateId:context.candidates[0].id,reason:'Get closer'});
   });
   const result=await compileNpcRepair(input,{configuration,request});
   expect(result).toMatchObject({status:'draft',proposal:{workerId:'leader',goalId:'failed',position:context.candidates[0].position}});
   expect(request).toHaveBeenCalledTimes(1);
   expect(()=>reviewNpcRepairChoice(context,{candidateId:'unknown',reason:'invented'})).toThrow();
   expect(()=>reviewNpcRepairChoice(context,{candidateId:context.candidates[0].id,reason:'x',goal:{kind:'mission'}})).toThrow();
   expect(reviewNpcRepairChoice(context,{candidateId:null,reason:'uncertain'}).status).toBe('review-required');
   expect((await compileNpcRepair({...input,context:{...context,candidates:[]}},{configuration,request})).status).toBe('review-required');
   expect(request).toHaveBeenCalledTimes(1);
 });
});

describe('opt-in local automatic recovery',()=>{
 const setup=(options={})=>{
   const f=fixture(options),nav=f.world.navigation;
   Object.assign(nav,{lastBuild:{success:true},isCurrentBuild:vi.fn(()=>true),reconcileDynamicObstacles:vi.fn(()=>({success:true})),
     queryReadyPath:vi.fn((a,b)=>({reachable:true,cost:Math.hypot(...b.map((v,i)=>v-a[i]))})),ensureBuilt:vi.fn(async()=>({success:true}))});
   const toggle=enabled=>f.npcs.command({operation:'set-auto-repair',actorId:'leader',enabled});
   const pass=()=>{for(let i=0;i<AUTO_RECOVERY_INTERVAL;i++)f.npcs.updateAutoRecovery();};
   return {...f,nav,toggle,pass};
 };
 it('does nothing by default and deterministic opt-in preserves the original graph and progress',()=>{
   const f=setup(),before=structuredClone(f.state());
   f.pass();expect(f.nav.queryReadyPath).not.toHaveBeenCalled();expect(f.state()).toEqual(before);
   f.toggle(true);f.pass();
   const after=f.state();
   expect(after.repairHistory).toMatchObject([{strategy:'local',position:[1.3,0,0],previous:before.missionProgress[1]}]);
   expect(after.missionProgress[0]).toEqual(before.missionProgress[0]);
   expect(after.config.goal.goals[1]).toEqual({...before.config.goal.goals[1],dependsOn:['done','recovery_1']});
   expect(f.nav.findPath).not.toHaveBeenCalled();expect(f.nav.queryReadyPath.mock.calls.length).toBeLessThanOrEqual(8);
   f.toggle(false);
   expect(f.state().config.autoRepair).toBeUndefined();
   expect(f.state().repairHistory).toEqual(after.repairHistory);
 });
 it('latches an empty reachable candidate set across ticks and JSON restore until explicit re-enable',()=>{
   const f=setup();f.toggle(true);f.nav.queryReadyPath.mockReturnValue({reachable:false,cost:null});
   f.pass();const count=f.nav.queryReadyPath.mock.calls.length;
   expect(f.state().autoRecovery).toMatchObject({status:'review-required',repairCount:0,reason:'NPC_REPAIR_NO_REACHABLE_CANDIDATE'});
   const saved=JSON.parse(JSON.stringify(f.state()));f.npcs.restore('leader',saved);
   for(let i=0;i<10;i++)f.pass();
   expect(f.nav.queryReadyPath).toHaveBeenCalledTimes(count);expect(f.state()).toEqual(saved);
   f.toggle(true);f.pass();expect(f.nav.queryReadyPath).toHaveBeenCalledTimes(count);
   f.toggle(false);f.toggle(true);
   f.nav.queryReadyPath.mockImplementation((a,b)=>({reachable:true,cost:Math.hypot(...b.map((v,i)=>v-a[i]))}));
   f.pass();expect(f.state().repairHistory).toHaveLength(1);
 });
 it('never automatically retries with cargo or an external reservation',()=>{
   for(const block of ['cargo','reservation']){
     const f=setup();f.toggle(true);
     if(block==='cargo')f.world.interactions.heldByAgent.mockReturnValue('payload');
     else f.world.agents.assertAvailable.mockImplementation(()=>{throw Error('reserved');});
     f.pass();
     expect(f.state().autoRecovery).toMatchObject({status:'review-required',reason:'NPC_REPAIR_NO_SAFE_FAILURE'});
     expect(f.nav.queryReadyPath).not.toHaveBeenCalled();expect(f.state().repairHistory).toBeUndefined();
   }
 });
 it('does not accept a helper when the original visit remains unreachable',()=>{
   const f=setup({visit:true});f.toggle(true);
   f.nav.queryReadyPath.mockImplementation((_a,b)=>({reachable:b[0]!==3||b[2]!==0,cost:2}));
   f.pass();
   expect(f.state().autoRecovery).toMatchObject({status:'review-required',reason:'NPC_REPAIR_NO_REACHABLE_CANDIDATE'});
   expect(f.state().repairHistory).toBeUndefined();
 });
 it('uses the same three-repair budget for automatic and manual recovery',()=>{
   const f=setup();f.toggle(true);f.pass();
   for(let i=1;i<=MAX_NPC_REPAIRS;i++){
     const helper=f.state().missionProgress.at(-1);helper.failedAttempts=1;helper.triedDestinations=[0];helper.lastFailure='unreachable';
     f.pass();
   }
   expect(f.state().repairHistory).toHaveLength(MAX_NPC_REPAIRS);
   expect(f.state().autoRecovery).toMatchObject({status:'review-required',repairCount:3,reason:'NPC_REPAIR_LIMIT'});
   expect(npcStateSchema.safeParse(f.state()).success).toBe(true);
 });
 it('warms a dirty navigation build once and never commits an asynchronous late result',async()=>{
   const f=setup();f.toggle(true);f.nav.isCurrentBuild.mockReturnValue(false);
   let complete;f.nav.ensureBuilt.mockImplementation(()=>new Promise(resolve=>{complete=resolve;}));
   f.pass();f.pass();expect(f.nav.ensureBuilt).toHaveBeenCalledTimes(1);
   expect(f.state().autoRecovery).toMatchObject({status:'waiting-navigation',waitTicks:60});
   f.toggle(false);const disabled=structuredClone(f.state());
   complete({success:true});await Promise.resolve();
   f.nav.isCurrentBuild.mockReturnValue(true);f.pass();
   expect(f.state()).toEqual(disabled);expect(f.nav.queryReadyPath).not.toHaveBeenCalled();
   f.toggle(true);f.pass();expect(f.state().repairHistory).toHaveLength(1);
 });
 it('ends a never-resolving navigation warmup after the bounded check budget',()=>{
   const f=setup();f.toggle(true);f.nav.isCurrentBuild.mockReturnValue(false);
   f.nav.ensureBuilt.mockReturnValue(new Promise(()=>{}));
   for(let i=0;i<AUTO_RECOVERY_NAV_LIMIT/AUTO_RECOVERY_INTERVAL;i++)f.pass();
   expect(f.nav.ensureBuilt).toHaveBeenCalledTimes(1);
   expect(f.state().autoRecovery).toMatchObject({status:'review-required',waitTicks:AUTO_RECOVERY_NAV_LIMIT,reason:'NPC_REPAIR_NAVIGATION_UNAVAILABLE'});
   const frozen=structuredClone(f.state());f.pass();expect(f.state()).toEqual(frozen);
   expect(npcStateSchema.safeParse(f.state()).success).toBe(true);
 });
});