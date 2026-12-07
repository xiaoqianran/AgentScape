import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createSession} from '../../../application/createSession.js';
import {createBlankWorld} from '../../../modules/world/content/blankWorld.js';
import {getConfig,loadPrivateEnv} from '../../../apps/agent-host/AgentHost.mjs';
import {compileNpcPlan} from '../../../apps/agent-host/NpcPlanCompiler.js';

// Explicit opt-in live model experiment. No personal scene data or credentials
// are printed or sent to the configured model; this creates an isolated world.
loadPrivateEnv('.env.local');
const config=getConfig(process.env);
const f=createSession(null,{environmentFactory:()=>createBlankWorld({id:'npc-live-plan-research'})});
const prompt='让 observer_01 实际观察 signal_01，确认观察成功后，再由 runner_01 到达坐标 (3,0,3)。';
try{
  await f.world.init();
  for(const [id,position] of [['coordinator',[0,0,-5]],['observer_01',[0,0,1]],['runner_01',[5,0,0]]])
    await f.scene.addModel({id,asset:'builtin://agent',position});
  await f.world.spawn('cup',{id:'signal_01',position:[0,.05,-1]});
  await f.world.navigation.ensureCurrent();
  const observation=await f.scene.npc({operation:'catalog',actorId:'coordinator'});
  const start=performance.now();
  const draft=await compileNpcPlan({runId:'live-npc-plan-research',prompt,catalog:observation.value},{configuration:config,timeoutMs:60000});
  const modelMs=performance.now()-start;
  console.log(JSON.stringify({model:config.taskCompilerModelId||config.modelId,modelMs:Math.round(modelMs),draft}));
  assert.equal(draft.status,'draft');
  assert.equal(draft.goal.kind,'team');
  // Separate user-authored oracle; do not score only against model-generated goals.
  assert.equal(draft.goal.tasks.length,2);
  const scout=draft.goal.tasks.find(t=>t.mission.goals.some(g=>g.kind==='observe'));
  const travel=draft.goal.tasks.find(t=>t.mission.goals.some(g=>g.kind==='visit'));
  assert.deepEqual(scout.candidates,['observer_01']);
  assert.deepEqual(travel.candidates,['runner_01']);
  assert.equal(scout.mission.goals.length,1);assert.equal(travel.mission.goals.length,1);
  assert.equal(scout.mission.goals[0].targetId,'signal_01');
  assert.deepEqual(travel.mission.goals[0].destinations,[[3,0,3]]);
  assert.ok(travel.dependsOn.includes(scout.id));
  assert.equal((await f.scene.npc({operation:'status'})).value.actors.length,0);
  const preview=await f.scene.npc({operation:'preview',actorId:'coordinator',config:{goal:draft.goal}},{expectedRevision:observation.revision});
  assert.equal(preview.value.valid,true);
  await f.scene.npc({operation:'apply-plan',actorId:'coordinator',config:preview.value.config},{expectedRevision:observation.revision});
  let final;
  const initialTick=f.world.simulation.tick;
  for(let i=0;i<150;i++){
    await f.scene.npc({operation:'step',steps:12});
    final=(await f.scene.npc({operation:'status'})).value.actors.find(a=>a.actorId==='coordinator').team;
    if(final.status!=='running')break;
  }
  const position=f.world.physics.getPosition('runner_01');
  console.log(JSON.stringify({final,runnerPosition:position,ticks:f.world.simulation.tick-initialTick,reservations:f.world.agents.status().reservations}));
  assert.equal(final.status,'completed');
  assert.ok(Math.hypot(position[0]-3,position[2]-3)<=.3);
  assert.equal(final.tasks.find(t=>t.id===scout.id).assignment.progress[0].evidence.targetId,'signal_01');
  assert.equal(f.world.agents.status().reservations.length,0);
}finally{f.scene.close();f.world.dispose();}
