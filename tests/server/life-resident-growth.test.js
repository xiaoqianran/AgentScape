import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initial,choose,advance,withResidentGrowth,assertResidentGrowthScope} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {residentInterestLevel} from '../../apps/life/domain/residents/ResidentPlanner.mjs';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {lifeModelPolicy} from '../../apps/agent-host/LifeModelPolicy.js';

const actorId='life_resident_a',need='spectrography',action='use:observation_rail:sweep_origin@1.0.0';
const scope=gameMinute=>({worldKey,actorId,gameMinute});
const worldKey=crypto.randomUUID();
const wrap=(state,minute)=>withResidentGrowth({calls:0,choice:'wait',agenda:['wait'],
  view:{actions:['wait',action],offers:[{action,need}]}},state,scope(minute));
const settle=(state,intent,decision,ok,minute)=>advance(state,minute,decision,ok,intent.agenda,0,
  {...scope(minute),growthIntent:intent.growth});
it('allows only current offer-bound goals and rejects caller assertions or replay as learning',async()=>{
  const state=initial(),intent=wrap(state,0);
  const spoof=await choose(intent,async()=>({actionId:'wait',goal:{actionId:'use:hidden:sweep_origin@1.0.0',days:2}}));
  expect(spoof.source).toBe('fallback');
  const valid=await choose(intent,async()=>({actionId:action,goal:{actionId:action,days:3}}));
  const forged={...valid,use:{verified:true,jobs:['job_'+crypto.randomUUID()]}};
  const saved=settle(state,intent,forged,true,0);
  expect(saved.growth).toMatchObject({interests:[],goal:{action,target:3,days:0,status:'active',source:'model'}});
  expect(assertResidentGrowthScope(saved,scope(0))).toBeUndefined();
  expect(()=>assertResidentGrowthScope(saved,{...scope(0),actorId:'foreign'})).toThrow('LIFE_GROWTH_SCOPE_MISMATCH');
  expect(()=>assertResidentGrowthScope(saved,{...scope(0),gameMinute:-1})).toThrow('LIFE_GROWTH_SCOPE_MISMATCH');
  expect(settle(initial(),intent,forged,true,0).growth).toBeUndefined();
  const tomorrow=wrap(saved,1440);
  const revise=await choose(tomorrow,async()=>({actionId:'wait',goal:{actionId:action,days:5}}));
  const revised=settle(saved,tomorrow,revise,true,1440);
  expect(revised.growth.goal).toMatchObject({target:5,days:0,status:'active'});
  const after=wrap(revised,1500);
  const drop=await choose(after,async()=>({actionId:'wait',goal:{abandon:true}}));
  expect(settle(revised,after,drop,true,1500).growth.goal.status).toBe('abandoned');
});

it('abandons a repeatedly blocked goal without inventing interests or achievements',async()=>{
  let state=initial();
  const blocked={verified:false,reason:'SKILL_RECIPE_STEP_UNVERIFIED'};
  const first=wrap(state,0);
  const decision=await choose(first,async()=>({actionId:action,goal:{actionId:action,days:3}}));
  state=settle(state,first,{...decision,use:blocked},false,0);
  expect(state.growth.goal).toMatchObject({days:0,blocks:1,status:'active'});
  const second=wrap(state,1440);
  state=settle(state,second,{action,source:'rule',use:blocked},false,1440);
  expect(state.growth).toMatchObject({interests:[],goal:{days:0,blocks:2,status:'abandoned'}});
});

const p={},player={},reader={};
const box=(id,position,size,parent=null)=>({id,position,size,parent,shape:'box',color:'#665533'});
const recipe={schema:'agentscape.skill-recipe',schemaVersion:1,id:'sweep_origin',version:'1.0.0',
  description:'Sweep a measuring arm out and back.',slots:['device'],
  steps:['open','close'].map(name=>({slot:'device',source:'asset',name,partName:'guide'}))};
const criteria=[{id:'returned',kind:'interaction-verified',targetId:'device',capability:'CLOSE',
  partName:'guide',source:'physical-articulation'}];
const apparatus={id:'observation_rail',position:[-11,0,2.38],purposes:[{need,recipe:recipe.id,version:recipe.version}],asset:{
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Spectrum scanner',type:'optical_fixture',
  components:[box('Mount',[0,.95,0],[.55,1.9,.48]),
    {id:'Guide',shape:'group',position:[0,2.07,0],size:[1,1,1],color:'#338899',collision:false},
    box('LensCell',[.10,0,0],[.36,.13,.12],'Guide')],
  motions:[{id:'guide',node:'Guide',type:'revolute',axis:[0,1,0],limits:[0,1.2],open:1,mass:1,stiffness:160,damping:20}]}};
const plugin={recipes:[{recipe,criteria}],objects:[apparatus],authorize:q=>q.actor===actorId&&q.target===apparatus.id};

it.each(['replacement','alternative'])('requires fresh physical evidence for a device %s',async mode=>{
  installHeadlessAssetIO();
  const {openScene}=await import('../../application/scene/SceneFacade.js');
  const {residentAffordances,withResidentOffers}=await import('../../apps/life/domain/residents/ResidentAffordances.mjs');
  const s=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Scope check',
    environment:{type:'builtin',id:'monument-hall'},objects:[]}});
  const obj={...apparatus,position:[0,0,3]},ctx={...scope(0),scene:s};
  try{
    await s.addModel({id:actorId,asset:'builtin://agent',position:[0,0,4.15]});await s.addModel(obj);
    const catalog=residentAffordances(plugin),state=initial();
    if(mode==='alternative'){
      ctx.gameMinute=1440;
      state.growth={worldKey,actorId,interests:[{need,level:32,minute:0}],goal:{
        action:'use:old_device:sweep_origin@1.0.0',need,source:'reflection',status:'active',
        days:1,target:2,blocks:0,lastJob:'job_'+crypto.randomUUID(),lastDay:0,since:0,minute:0}};
    }
    const select=()=>catalog.rank(s,actorId,state,ctx.gameMinute,ctx,{emergence:true});
    expect(select()[0]?.action).toBe(action);
    await s.remove({id:obj.id});await s.addModel(obj);
    expect((await catalog.execute(s,actorId,action,()=>{throw Error('stale start');},ctx)).verified).toBe(false);
    const offers=select(),intent=withResidentGrowth(withResidentOffers({choice:'wait',agenda:['wait'],view:{actions:['wait'],agenda:['wait']}},offers),state,ctx);
    if(mode==='alternative'){
      expect(intent.choice).toBe(action);
      expect(intent.view.growth.goal).toMatchObject({available:true,actionId:action,days:1});
      expect(state.growth.goal.action).not.toBe(action);
    }
    const use=await catalog.execute(s,actorId,action,async({job})=>{
      for(let i=0;i<3600&&s.getJob(job.id).status==='running';i++){s.step();if(i%12===0)await new Promise(r=>setImmediate(r));}
    },ctx);expect(use.verified).toBe(true);
    if(mode==='replacement'){await s.remove({id:obj.id});await s.addModel(obj);}
    const next=advance(state,ctx.gameMinute,{action,use,source:'rule'},true,intent.agenda,0,{...ctx,growthIntent:intent.growth});
    if(mode==='alternative')expect(next.growth.goal).toMatchObject({action,days:2,status:'completed',lastJob:use.jobs.at(-1)});
    else expect(next.growth?.interests??[]).toEqual([]);
  }finally{s.close();}
},30000);

it.each(['goap','model'])('discovers a new topic and reaches own two-day objective in a real headless host (%s)',async route=>{
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'resident-growth-'));
  let minute=0,calls=0;
  const transport=async(_,options)=>{
    calls++;
    const request=JSON.parse(options.body),view=JSON.parse(request.messages[1].content);
    expect(view.actions).toContain(action);
    expect(view.growth.goalChoices).toContainEqual({actionId:action,need});
    const result={actionId:action,goal:{actionId:action,days:view.growth.goal?2:3}};
    return Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
  };
  const policy=route==='model'?lifeModelPolicy({AGENTSCAPE_TEST_LLM_API_KEY:'fixture',
    AGENTSCAPE_TEST_LLM_MODEL:'fixture',AGENTSCAPE_TEST_LLM_BASE_URL:'https://example.invalid/v1'},undefined,transport):route;
  const open=serve=>withResidentShiftHost({worldId:'growth',ownerId:'owner',directory,principal:p,playerPrincipal:player,
    grants:new Map([[reader,actorId]]),now:()=>1700000000000+minute*60000,pollMs:999999,
    autonomy:{emergence:true,policy,affordances:plugin}},serve);
  let first;
  try{
    await open(async host=>{
      await host.wake(p);
      const a=host.observe(p).autonomy;
      expect(a.history.at(-1),JSON.stringify(a)).toMatchObject({action,status:'verified',source:route==='model'?'model':'rule'});
      expect(a.history.at(-1).use.jobs).toHaveLength(2);
      expect(a.growth).toMatchObject({interests:[{need,minute:0,level:32}],goal:{action,days:1,lastDay:0,target:route==='model'?3:2,
        status:'active',source:route==='model'?'model':'reflection'}});
      expect(a.history.at(-1).use.jobs).toContain(a.growth.goal.lastJob);
      expect(host.observe(player).autonomy).not.toHaveProperty('growth');
      expect(host.observe(reader).autonomy).not.toHaveProperty('growth');
      first=a.growth;
    });
    await open(async host=>{
      expect(host.observe(p).autonomy.growth).toEqual(first);
      minute=1440;await host.wake(p);
      const a=host.observe(p).autonomy;
      expect(a.history.at(-1).status).toBe('verified');
      expect(a.growth.goal).toMatchObject({days:2,lastDay:1,target:2,status:'completed'});
      expect(a.growth.goal.lastJob).not.toBe(first.goal.lastJob);
      expect(a.history.at(-1).use.jobs).toContain(a.growth.goal.lastJob);
      expect(residentInterestLevel(a,need,1440)).toBe(40);
      expect(residentInterestLevel(a,need,30*1440)).toBeNull();
    });
    expect(calls).toBe(route==='model'?2:0);
  }finally{await rm(directory,{recursive:true,force:true});}
},60000);

it('keeps explicit goals pinned and declines blocked or unrelated alternatives',()=>{
  const other='use:other_device:sweep_origin@1.0.0';
  const pick=(source,offer)=>withResidentGrowth({choice:'wait',agenda:[],
    view:{actions:['wait',other],offers:[{action:other,...offer}]}},
    {...initial(),growth:{worldKey,actorId,interests:[],goal:{action,need,source,minute:0,status:'active',target:2,days:0}}},
    scope(1440)).choice;
  expect(pick('model',{need})).toBe('wait');
  expect(pick('reflection',{need:'other'})).toBe('wait');
  expect(pick('reflection',{need,experience:{status:'blocked'}})).toBe('wait');
});
