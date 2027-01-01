import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {advance,choose,initial,plan,residentState,withResidentGrowth} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {withResidentOffers} from '../../apps/life/domain/residents/ResidentAffordances.mjs';
import {assertExplorationScope,explorationView} from '../../apps/life/domain/residents/ResidentExploration.mjs';
import {lifeModelPolicy} from '../../apps/agent-host/LifeModelPolicy.js';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {captureVisibleObjects} from '../../apps/life/domain/residents/ResidentPerception.mjs';
import {createLifeStudioCreator} from '../../apps/agent-host/LifeStudioCreator.js';
import {shadowTheatreCandidate} from '../../examples/evolution/shadowTheatre.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {lifeEconomyCodec} from '../../apps/life/domain/economy/LifeEconomy.js';
import {surfaceAcousticsStateCodec} from '../../apps/life/domain/residents/ResidentSensing.mjs';

const actorId='life_resident_a';
const scope={actorId,worldKey:crypto.randomUUID(),gameMinute:0,openEnded:true};
const intention={goal:'绘制晨光街区的声景地图',note:'先找一处远离入口的观察点'};
const first={moveTo:[-8.25,4.6],rememberAs:'听风处',intention};
const config={AGENTSCAPE_TEST_LLM_API_KEY:'fixture',AGENTSCAPE_TEST_LLM_MODEL:'offline',AGENTSCAPE_TEST_LLM_BASE_URL:'https://example.invalid/v1'};

const machines=()=>['west','east'].map((id,i)=>({id,position:[-11.8+i*1.55,0,2.46],
  asset:structuredClone(shadowTheatreCandidate.world.models[0].asset)}));
const signal={trySteps:['open','close'].map(name=>({target:'west',name,partName:'lift'})),learnAs:'闪烁一次'};
async function raisedPanels(disk,objects){
  const scene=await openScenePackage((await disk.read()).bundle,{extensionCodecs:[lifeEconomyCodec,surfaceAcousticsStateCodec]});
  try{
    return objects.map(({id})=>{
      const lift=scene.inspect(id,{actor:actorId}).actions.find(a=>a.partName==='lift'&&a.action==='open');
      const position=lift.state.coordinate;
      expect(Math.min(Math.abs(position),Math.abs(position-.42))).toBeLessThan(.03);
      return position>.4;
    });
  }finally{scene.close();}
}

it.each(['revoke','lost-sight','unavailable'])('discards a blocked procedure and all partial changes (%s)',mode=>district(
  async({open,principal,reader,player,disk,at})=>{
    installHeadlessAssetIO();
    let permitted=true;
    const objects=machines(),views=[];
    const affordances={objects,recipes:[],authorize:({target})=>objects.some(o=>o.id===target),allowPart:()=>{
      if(mode==='unavailable'&&!permitted)throw Error('offline');
      return permitted;
    }};
    const policy=view=>{
      views.push(view);
      if(views.length>1)return {actionId:'wait'};
      if(mode!=='lost-sight')permitted=false;
      // Approaching the first unit turns the actor away from the second.
      return {trySteps:objects.map(({id})=>({target:id,name:'open',partName:'lift'})),learnAs:'两个信号'};
    };
    await open({openEnded:true,affordances,policy},async host=>{
      const before=host.observe(principal).positions;
      await host.wake(principal);
      const {autonomy,positions}=host.observe(principal);
      expect(views[0].exploration.visible.filter(o=>o.operations?.length)).toHaveLength(2);
      const steps=objects.map((_,slot)=>({slot,name:'open',partName:'lift'}));
      expect(autonomy.history.at(-1)).toEqual({minute:0,source:'model',action:'experiment',status:'blocked',procedure:{steps}});
      expect(autonomy.exploration?.procedures).toBeUndefined();
      expect(positions).toEqual(before);
      for(const caller of [reader,player])expect(host.observe(caller).autonomy.history.at(-1)).not.toHaveProperty('procedure');
      at(10);await host.wake(principal);
      expect(views[1].history.at(-1).procedure).toEqual({steps});
      expect(views[1].exploration.procedures).toBeUndefined();
      expect(host.observe(principal).fault).toBeFalsy();
    });
    expect(await raisedPanels(disk,objects)).toEqual([false,false]);
  }),30000);
it.each([1,2])('learns an unregistered sequence of %i steps, then binds it to another visible machine',count=>district(
  async({open,principal,reader,player,at,disk})=>{
    installHeadlessAssetIO();
    const objects=machines();
    const trial={trySteps:signal.trySteps.slice(0,count),learnAs:count===1?'升起':signal.learnAs};
    const repeat={repeat:trial.learnAs,targets:['east']};
    const commands=[trial,repeat,{moveTo:[-11,5]},{moveTo:[-11,3.6]},repeat];
    const views=[];
    const autonomy={openEnded:true,policy:view=>{views.push(view);return commands.shift();},
      affordances:{objects,recipes:[],authorize:({actor,target})=>actor===actorId&&objects.some(o=>o.id===target),
        allowPart:({partName})=>partName==='lift'}};
    let learned,jobs;
    await open(autonomy,async host=>{
      await host.wake(principal);
      const a=host.observe(principal).autonomy;
      expect(views[0].exploration.visible.map(x=>x.id).sort()).toEqual(['east','west']);
      expect(views[0].exploration.visible[0].operations).toEqual([{name:'open',partName:'lift'},{name:'close',partName:'lift'}]);
      expect(a.history.at(-1)).toMatchObject({action:'experiment',status:'verified'});
      jobs=a.history.at(-1).procedure.jobs;
      expect(jobs).toHaveLength(count);
      learned=a.exploration.procedures;
      expect(learned).toEqual([{name:trial.learnAs,minute:0,steps:trial.trySteps.map(({partName,name})=>({slot:0,partName,name}))}]);
      for(const caller of [reader,player]){
        const projection=JSON.stringify(host.observe(caller));
        expect(projection).not.toContain(trial.learnAs);
        expect(projection).not.toContain(jobs[0]);
      }
    });
    expect(await raisedPanels(disk,objects)).toEqual([count===1,false]);
    await open(autonomy,async host=>{
      at(60);await host.wake(principal);
      expect(views[1].exploration.procedures).toEqual(learned);
      expect(views[1].history.at(-1).procedure).toEqual({steps:learned[0].steps});
      expect(JSON.stringify(views[1])).not.toContain(jobs[0]);
      expect(views[1].exploration.visible.map(o=>o.id)).not.toContain('east');
      expect(host.observe(principal).autonomy.history.at(-1)).toMatchObject({action:'wait',source:'fallback'});
      for(const minute of [120,180,240]){at(minute);await host.wake(principal);}
      const a=host.observe(principal).autonomy;
      expect(a.history.at(-1)).toMatchObject({action:'experiment',status:'verified'});
      expect(new Set([...jobs,...a.history.at(-1).procedure.jobs]).size).toBe(2*count);
      expect(a.exploration.procedures).toEqual(learned);
      expect(a.ledger).toEqual([]);
    });
    expect(await raisedPanels(disk,objects)).toEqual([count===1,count===1]);
  }),30000);

it('admits one bounded step and personal intent only in an open planning round',async()=>{
  const intent=plan(initial(),0,'street');
  const reply=value=>choose(intent,async()=>value);
  const fallback={action:intent.choice,source:'fallback'};
  expect(await reply(first)).toEqual(fallback);
  intent.view.exploration=explorationView(initial(),scope,[-11,0,3.3]);
  expect(await reply(first)).toEqual({action:'explore',source:'model',target:first.moveTo,rememberAs:first.rememberAs,intention});
  for(const invalid of [
    {actionId:'teleport',intention},{actionId:'explore'}, {actionId:'creation_studio',brief:'unauthorized'},
    {...first,actionId:'home'}, {...first,verified:true},
    {...first,moveTo:[NaN,0]}, {...first,moveTo:[0,8]}, {...first,moveTo:[0,0,0]},
    {returnTo:'unvisited'}, {...first,rememberAs:' '}, {...first,intention:{goal:'a'.repeat(241)}},
    {...first,intention:{...intention,completed:true}}, {actionId:'wait',intention,goal:{abandon:true}}
  ])expect(await reply(invalid)).toEqual(fallback);
  expect(await choose(intent,view=>{
    view.exploration.places.push({name:'unvisited',point:[0,0]});
    return {returnTo:'unvisited'};
  })).toEqual(fallback);
  const next=advance(initial(),0,await reply({actionId:'wait',intention}),true,[],0,scope);
  expect(next.exploration.intention).toEqual({...intention,since:0,updated:0});
  expect(next.growth).toBeUndefined();
  expect(()=>assertExplorationScope(next,{...scope,actorId:'other'})).toThrow('LIFE_EXPLORATION_SCOPE_MISMATCH');
  expect(()=>residentState.parse({...next,history:[{minute:0,action:'explore',source:'model',status:'verified'}]})).toThrow();
});

async function district(run){
  const directory=await mkdtemp(join(tmpdir(),'life-open-'));
  const principal={},player={},reader={},peer={};
  const owner={worldId:'field',ownerId:'owner'};
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId:owner.worldId,actorId:owner.ownerId,maxBytes:1048576});
  let minute=0;
  const open=(autonomy,serve,extra={})=>withResidentShiftHost({...owner,directory,principal,playerPrincipal:player,
    grants:new Map([[reader,actorId],[peer,'life_resident_b']]),now:()=>1700000000000+minute*60000,pollMs:999999,
    autonomy,...extra},serve);
  try{await run({open,principal,player,reader,peer,disk,at:m=>{minute=m;}});}
  finally{await rm(directory,{recursive:true,force:true});}
}

it('keeps choices open after repeated or blocked actions and when a high-scored offer arrives',async()=>{
  const state=initial();
  state.history=['home','stroll','stroll'].map((action,i)=>({action,minute:i,source:'model',status:i?'verified':'blocked'}));
  const planning=plan(state,10,'street',undefined,undefined,{scope:{...scope,gameMinute:10},position:[0,0,0]});
  const offer={action:'use:lever:first@1.0.0',need:'light',score:100};
  const proposed=withResidentGrowth(withResidentOffers(planning,[offer]),state,{...scope,gameMinute:10});
  expect(proposed.view.actions).toEqual(expect.arrayContaining(['stroll','home','wait',offer.action]));
  expect(proposed.view.growth.goalChoices).toContainEqual({actionId:offer.action,need:'light'});
  expect(proposed.view).not.toHaveProperty('preferred');
  expect(proposed.view).not.toHaveProperty('agenda');
  expect(proposed.agenda).toEqual([]);
  expect(await choose(proposed,()=>({actionId:'invented'}))).toEqual({action:'wait',source:'fallback'});
  const routine=plan(state,10,'street').view;
  expect(routine.actions).not.toContain('home');
  expect(routine.actions).not.toContain('stroll');
});

it('waits at the call limit, resumes on a new day, and preserves private intent across recovery and mode changes',()=>district(
  async({open,principal,disk,at})=>{
    const views=[];
    const policy=view=>{
      views.push(view);
      return {actionId:'wait',...(views.length===1?{intention}:{})};
    };
    const autonomy={openEnded:true,policy};
    await open(autonomy,host=>host.wake(principal));
    const exhausted=await disk.read();
    exhausted.autonomy.calls=24;
    await disk.write(exhausted);
    await open(autonomy,async host=>{
      at(60);await host.wake(principal);
      const idle=host.observe(principal).autonomy;
      expect(views).toHaveLength(1);
      expect(idle.history.at(-1)).toMatchObject({action:'wait',source:'rule'});
      expect(idle.ledger).toEqual([]);
      at(1440);await host.wake(principal);
      expect(views[1].exploration.intention).toMatchObject(intention);
      expect(host.observe(principal).autonomy).toMatchObject({calls:1,day:1});
    });
    await open({policy},async host=>{
      at(1500);await host.wake(principal);
      expect(views[2]).not.toHaveProperty('exploration');
      expect(JSON.stringify(views[2])).not.toContain(intention.note);
    });
    const tired=await disk.read();
    tired.autonomy.energy=25;
    await disk.write(tired);
    await open(autonomy,async host=>{
      for(const [minute,action] of [[1560,'home'],[1620,'rest']]){
        at(minute);await host.wake(principal);
        expect(host.observe(principal).autonomy.history.at(-1)).toMatchObject({action,status:'verified',source:'rule'});
      }
      expect(views).toHaveLength(3);
      at(1680);await host.wake(principal);
      expect(views[3].energy).toBeGreaterThan(25);
      expect(views[3].exploration.intention).toMatchObject(intention);
    });
  }),30000);

it('walks off the room menu, remembers and revisits a place across restart, and keeps personal notes private',()=>district(
  async({open,principal,player,reader,peer,disk,at})=>{
    const requests=[],responses=[first,{moveTo:[-4,4],intention:{...intention,note:'对比另一处位置'}},{returnTo:first.rememberAs},{actionId:'wait',intention:null}];
    const policy=lifeModelPolicy(config,undefined,async(_,options)=>{
      const body=JSON.parse(options.body);
      requests.push({view:JSON.parse(body.messages[1].content),prompt:body.messages[0].content});
      return Response.json({choices:[{message:{content:JSON.stringify(responses.shift())}}]});
    });
    const autonomy={policy,openEnded:true};
    let saved;
    await open(autonomy,async host=>{
      await host.wake(principal);
      const state=host.observe(principal);
      saved=state.autonomy;
      expect(saved.history.at(-1)).toMatchObject({action:'explore',source:'model',status:'verified',
        journey:{target:first.moveTo,jobId:expect.stringMatching(/^job_/)}});
      expect(saved.history.at(-1).journey.position).toEqual([state.positions[actorId][0],state.positions[actorId][2]]);
      expect(saved.exploration.places).toEqual([{point:first.moveTo,name:first.rememberAs,minute:0}]);
      expect(saved.memory.pending).toEqual([]);
      expect(requests[0].prompt).toContain('moveTo');
      expect(requests[0].view).not.toHaveProperty('preferred');
      expect(requests[0].view.exploration).toMatchObject({forward:[0,-1],sight:{radius:12,horizontalDegrees:120}});
      const sight=requests[0].view.exploration.visible;
      expect(sight).toContainEqual(expect.objectContaining({id:'home_desk',position:[-7,-1.6]}));
      expect(sight.some(x=>x.id==='life_player')).toBe(false);
      for(const caller of [reader,player,peer]){
        const projection=JSON.stringify(host.observe(caller));
        for(const privateText of [intention.goal,intention.note,first.rememberAs,'journey'])expect(projection).not.toContain(privateText);
      }
    });
    await open(autonomy,async host=>{
      expect(host.observe(principal).autonomy.exploration).toEqual(saved.exploration);
      at(60);await host.wake(principal);
      expect(requests[1].view.exploration.intention).toMatchObject(intention);
      expect(requests[1].view.history.at(-1).journey).not.toHaveProperty('jobId');
      expect(host.observe(principal).autonomy.exploration.intention).toMatchObject({since:0,updated:60,note:'对比另一处位置'});
      at(120);await host.wake(principal);
      const revisit=host.observe(principal).autonomy.history.at(-1);
      expect(revisit).toMatchObject({status:'verified',journey:{target:first.moveTo}});
      expect(revisit.journey.jobId).not.toBe(saved.history.at(-1).journey.jobId);
      at(180);await host.wake(principal);
      expect(host.observe(principal).autonomy.exploration.intention).toBeUndefined();
      expect(requests).toHaveLength(4);
    });
    const record=await disk.read();
    record.autonomy.exploration.worldKey=crypto.randomUUID();
    await disk.write(record);
    await expect(open(autonomy,()=>{})).rejects.toThrow('LIFE_EXPLORATION_SCOPE_MISMATCH');
  }),45000);

it('rolls back an interrupted trip, keeps the question, and replans from the actual position',()=>district(
  async({open,principal,at})=>{
    const views=[];
    const policy=view=>{views.push(view);return views.length===1?first:{actionId:'wait'};};
    await open({policy,openEnded:true},async host=>{
      const original=host.observe(principal).positions[actorId];
      await host.wake(principal);
      const blocked=host.observe(principal);
      expect(blocked.autonomy.history.at(-1)).toMatchObject({status:'blocked',journey:{status:'blocked',target:first.moveTo}});
      expect(blocked.autonomy.exploration.places).toEqual([]);
      expect(blocked.positions[actorId]).toEqual(original);
      at(10);await host.wake(principal);
      expect(views[1].exploration.intention.goal).toBe(intention.goal);
      expect(views[1].history.at(-1).journey.status).toBe('blocked');
      expect(host.observe(principal).autonomy.history.at(-1)).toMatchObject({action:'wait',status:'verified'});
    },{maxSteps:2});
  }),30000);

it('projects only actor-visible, still permitted objects into the detached view',()=>{
  const item={visibility:'visible',id:'table',position:[4,0,6],distance:2,label:'Table',state:{private:true}};
  const scene={observeAgents:()=>({observations:[{actorId,view:'actor',status:'observed',forward:[1,0,0],
    ambient:{weather:'rain',daylight:.6,temperatureC:17,cloudSeed:23},lastSeen:[{id:'hidden'}],
    observations:[item,{...item,id:'occluded',visibility:'occluded'},{...item,id:'hidden'}]}]})};
  let allowed='table';
  const current=captureVisibleObjects(scene,actorId,id=>id===allowed);
  expect(current()).toEqual({forward:[1,0],ambient:{weather:'rain',daylight:.6,temperatureC:17},
    visible:[{id:'table',position:[4,6],distance:2,label:'Table'}]});
  allowed='hidden';
  expect(current().visible).toEqual([]);
  expect(captureVisibleObjects(scene,'other',()=>true)()).toEqual({visible:[]});
});

it.each(['throw','mismatch'])('retires a consumed workshop claim after %s and a restart without retrying',mode=>district(
  async({open,principal,disk,at})=>{
    const claims=[],views=[];
    let snapshot;
    const propose=async({host,principal,residentId})=>{
      const claim=await host.claimResidentProblem(principal,residentId);
      if(!claim)return {status:'no-problem'};
      claims.push(claim);
      snapshot=await disk.read();
      if(mode==='throw')throw Error('provider offline');
      return {visitMinute:claim.visitMinute,source:{problemId:'different_visit'},status:'awaiting-approval'};
    };
    const autonomy={openEnded:true,invention:{acceptBrief:true,propose,onResult(){}},policy:view=>{
      views.push(view);
      return views.length===1?{actionId:'creation_studio',brief:'试验信号装置'}:{actionId:'wait'};
    }};
    await open(autonomy,async host=>{
      await host.wake(principal);
      expect(snapshot.autonomy.exploration.experiment.status).toBe('submitted');
      expect(host.observe(principal).autonomy.exploration.experiment.status).toBe('unavailable');
      expect(host.observe(principal).fault).toBeFalsy();
    });
    // Restore the exact durable checkpoint immediately after the claim.
    await disk.write(snapshot);
    await open(autonomy,async host=>{
      expect(host.observe(principal).autonomy.exploration.experiment.status).toBe('unavailable');
      await host.wake(principal);
      at(60);await host.wake(principal);
      expect(views[1].exploration.experiment.status).toBe('unavailable');
      expect(views[1].exploration.workshop).toBeUndefined();
      expect(claims).toHaveLength(1);
      expect((await disk.read()).inventionDays[actorId]).toBe(0);
    });
  }),30000);

it('uses a self-authored brief once, runs independent physical trials, and reports only the review state',()=>district(
  async({open,principal,player,reader,disk,at})=>{
    const brief='升起一块剪影，让远处的人也能看到信号';
    const requests=[],results=[],views=[];
    const propose=createLifeStudioCreator({maxAttempts:1,
      provider:{kind:'synthetic',id:'offline-inventor',propose(input){
        requests.push(input);
        return structuredClone(shadowTheatreCandidate);
      }}},{
      allowedEnvironments:['monument-hall'],capabilities:[{source:'asset',name:'open'}],
      criteria:[{id:'raised',kind:'interaction-verified',targetId:'stage',capability:'OPEN',partName:'lift',source:'physical-articulation'}],
      cases:[{id:'aisle',actorPosition:[0,0,0]},{id:'wing',offset:[4,0,0],actorPosition:[1,0,0]}]
    });
    const autonomy={openEnded:true,invention:{acceptBrief:true,propose,onResult:r=>results.push(r)},policy:view=>{
      views.push(view);
      return views.length===1?{actionId:view.exploration.workshop,brief,intention}:{actionId:'wait'};
    }};
    await open(autonomy,async host=>{
      await host.wake(principal);
      const state=host.observe(principal).autonomy;
      expect(state.history.at(-1)).toMatchObject({action:'creation_studio',status:'verified'});
      expect(requests).toHaveLength(1);
      expect(requests[0].problem.summary).toBe(brief);
      expect(JSON.stringify(requests[0])).not.toContain(intention.note);
      expect(results[0]?.status,JSON.stringify(results[0]?.attempts)).toBe('awaiting-approval');
      expect(results[0].report.trials).toHaveLength(2);
      expect(results[0].report.trials.every(t=>t.passed&&t.steps[0].outcome.physicsVerified)).toBe(true);
      expect(state.exploration.experiment).toEqual({minute:0,brief,status:'awaiting-approval'});
      for(const caller of [player,reader])expect(JSON.stringify(host.observe(caller))).not.toContain(brief);
      expect((await disk.read()).installations).toBeUndefined();
    });
    await open(autonomy,async host=>{
      await host.wake(principal);
      at(60);await host.wake(principal);
      expect(views[1].exploration.experiment.status).toBe('awaiting-approval');
      expect(views[1].exploration.workshop).toBeUndefined();
      expect(views[1].exploration).not.toHaveProperty('report');
      expect(requests).toHaveLength(1);
    });
  }),45000);
