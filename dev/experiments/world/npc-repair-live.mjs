import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createSession} from '../../../application/createSession.js';
import {createBlankWorld} from '../../../modules/world/content/blankWorld.js';
import {getConfig,loadPrivateEnv} from '../../../apps/agent-host/AgentHost.mjs';
import {compileNpcRepair} from '../../../apps/agent-host/NpcPlanCompiler.js';

loadPrivateEnv('.env.local');
const config=getConfig(process.env);
const f=createSession(null,{environmentFactory:()=>createBlankWorld({id:'npc-live-repair-research'})});
const request={kind:'mission',goals:[
  {id:'origin',kind:'visit',destinations:[[-6,0,0]]},
  {id:'inspect',kind:'observe',targetId:'signal_01',dependsOn:['origin'],maxAttempts:1},
  {id:'return',kind:'visit',destinations:[[-6,0,2]],dependsOn:['inspect']}
]};
const read=async()=> (await f.scene.npc({operation:'status'})).value.actors.find(a=>a.actorId==='explorer');
const tick=async(n=6)=> f.scene.npc({operation:'step',steps:n});
try{
  await f.world.init();
  await f.scene.addModel({id:'explorer',asset:'builtin://agent',position:[-6,0,0]});
  await f.world.spawn('cup',{id:'signal_01',position:[3,.05,0]});
  await f.world.navigation.ensureCurrent();
  await f.scene.npc({operation:'set',actorId:'explorer',config:{goal:request,radius:3,intervalTicks:6,speed:2}});
  for(let i=0;i<20;i++){await tick();if((await read()).mission.status==='failed')break;}
  const failed=await read();
  assert.equal(failed.mission.status,'failed');assert.equal(failed.mission.goals[1].lastFailure,'not-visible');
  const context=await f.scene.npc({operation:'repair-context',actorId:'explorer'});
  assert.ok(context.value.candidates.length);
  const start=performance.now(),draft=await compileNpcRepair({runId:'npc-live-repair-123',context:context.value},{configuration:config,timeoutMs:60000});
  console.log(JSON.stringify({model:config.taskCompilerModelId||config.modelId,modelMs:Math.round(performance.now()-start),failed:failed.mission,candidates:context.value.candidates,draft}));
  assert.equal(draft.status,'draft');assert.equal(draft.proposal.goalId,'inspect');
  assert.deepEqual((await read()).mission,failed.mission);
  const preview=await f.scene.npc({operation:'preview-repair',actorId:'explorer',proposal:draft.proposal},{expectedRevision:context.revision});
  assert.equal(preview.value.valid,true);
  const old=failed.config.goal.goals,newGoals=preview.value.goal.goals;
  assert.equal(newGoals.length,old.length+1);
  assert.deepEqual(newGoals[0],old[0]);assert.deepEqual(newGoals[2],old[2]);
  assert.deepEqual(newGoals[1],{...old[1],dependsOn:[...old[1].dependsOn,preview.value.history.waypointId]});
  await f.scene.npc({operation:'apply-repair',actorId:'explorer',proposal:draft.proposal},{expectedRevision:context.revision});
  assert.deepEqual((await read()).missionProgress[0],failed.missionProgress[0]);
  const initialTick=f.world.simulation.tick;
  let final;
  for(let i=0;i<240;i++){await tick(12);final=await read();if(final.mission.status!=='running')break;}
  const own=f.world.physics.getPosition('explorer');
  console.log(JSON.stringify({ticks:f.world.simulation.tick-initialTick,final:final.mission,history:final.repairHistory,actorPosition:own}));
  assert.equal(final.mission.status,'completed');
  assert.deepEqual(final.missionProgress[0],failed.missionProgress[0]);
  assert.equal(final.missionProgress[1].evidence.targetId,'signal_01');
  assert.ok(Math.hypot(own[0]+6,own[2]-2)<=.3);
  assert.deepEqual(final.repairHistory[0].previous,failed.missionProgress[1]);
}finally{f.scene.close();f.world.dispose();}
