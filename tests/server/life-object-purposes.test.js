import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {initial,advance,residentState} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {residentAffordances} from '../../apps/life/domain/residents/ResidentAffordances.mjs';
import {bindManagedHost} from '../../application/scene/ManagedHostBindings.js';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {openScenePackage as openPackage} from '../../application/scene/ScenePackage.js';
import {lifeEconomyCodec} from '../../apps/life/domain/economy/LifeEconomy.js';
const openScenePackage=bundle=>openPackage(bundle,{extensionCodecs:[lifeEconomyCodec]});
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';

const actor='life_resident_a',p={},b={},player={};
const purpose={need:'curiosity',recipe:'raise_sight',version:'1.0.0'};
const recipe={schema:'agentscape.skill-recipe',schemaVersion:1,id:purpose.recipe,version:purpose.version,
  description:'Raise the measurement sled until its guide reaches the calibration mark.',
  slots:['device'],steps:[{slot:'device',source:'asset',name:'open',partName:'guide'}]};
const criteria=[{id:'raised',kind:'interaction-verified',targetId:'device',capability:'OPEN',partName:'guide',source:'physical-articulation'}];
function apparatus(id){
  const box=(id,position,size,parent=null)=>({id,position,size,parent,shape:'box',color:'#665533'});
  return {id,position:[-12.05,0,2.4],purposes:[purpose],asset:{
    schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Optical spectrum comparison bench',type:'spectrum_bench',
    components:[box('Foot',[0,.12,0],[.8,.24,.7]),box('Stand',[-.27,.52,0],[.12,.64,.16]),
      {id:'Guide',shape:'group',position:[0,.8,0],size:[1,1,1],color:'#338899',collision:false},
      box('LensCell',[0,0,0],[.36,.11,.25],'Guide')],
    motions:[{id:'guide',node:'Guide',type:'prismatic',axis:[0,1,0],limits:[0,.6],open:.5,mass:1,stiffness:600,damping:30}]}};
}
const action=id=>'use:'+id+':raise_sight@1.0.0';
async function fixture(id,blocked,test,extra={}){
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'resident-purpose-'));
  const plugin=extra.plugin??{recipes:[{recipe,criteria}],objects:[apparatus(id),...(blocked?[{id:'fixed_travel_stop',position:[-12.05,.99,2.4],asset:{schema:'agentscape.asset-recipe',schemaVersion:1,id:'lab_stop',parts:[{id:'stop',geometry:{type:'box',size:[.5,.12,.42]}}],capabilities:{level:'physical',physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.25,.06,.21]}]}}}}]:[])],authorize:({actor:a,target})=>a===actor&&target===id};
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId:'test',actorId:'owner',maxBytes:1048576});
  const open=serve=>withResidentShiftHost({worldId:'test',ownerId:'owner',directory,principal:p,playerPrincipal:player,grants:new Map([[b,'life_resident_b']]),
    now:()=>1700000000000,pollMs:999999,autonomy:{policy:extra.policy??'goap',profile:{curiosity:100},peerProfile:{curiosity:0,music:0,sociability:0},affordances:plugin}},serve);
  try{await test(open,disk);}finally{await rm(directory,{recursive:true,force:true});}
}
it.each(['lumen_bench','prism_table'])('ordinary resident autonomously discovers and uses %s, survives reopen without replay',async(id)=>{
  await fixture(id,false,async(open,disk)=>{
    let event;
    await open(async host=>{
      await host.wake(p);
      event=host.observe(p).autonomy.history.at(-1);
      expect(event).toMatchObject({action:action(id),source:'rule',status:'verified',use:{verified:true,jobs:[expect.any(String)]}});
      expect(host.observe(b).autonomy).toBeUndefined();
      expect(JSON.stringify(host.observe(player).autonomy)).not.toContain(id);
    });
    const bundle=(await disk.read()).bundle;
    expect(bundle.project.objects.find(o=>o.id===id).purposes).toEqual([purpose]);
    const scene=await openScenePackage(bundle);
    try{
      const item=scene.inspect(id,{actor});
      expect(item.purposes).toEqual([purpose]);
      expect(item.actions.find(a=>a.partName==='guide'&&a.action==='open').state.coordinate).toBeGreaterThan(.4);
    }finally{scene.close();}
    await open(async host=>{await host.wake(p);expect(host.observe(p).autonomy.history).toEqual([event]);});
  });
},30000);

it('a physical stop on the same guide records a blocked attempt, never a successful use',async()=>{
  const id='blocked_bench';
  await fixture(id,true,async(open,disk)=>{
    await open(async host=>{
      await host.wake(p);
      expect(host.observe(p).autonomy.history.at(-1)).toMatchObject({action:action(id),status:'blocked',use:{verified:false,reason:'SKILL_RECIPE_STEP_UNVERIFIED',stepReason:expect.any(String)}});
    });
    const scene=await openScenePackage((await disk.read()).bundle);
    try{expect(scene.inspect(id,{actor}).actions.find(a=>a.partName==='guide'&&a.action==='open').state.coordinate).toBeLessThan(.2);}
    finally{scene.close();}
  });
},30000);

it('second resident discovers a different rotary mechanism and executes two verified jobs in duo mode',async()=>{
  const id='colour_viewer',peer='life_resident_b';
  const wheel={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Polarizing colour wheel',type:'colour_viewer',
    components:[{id:'Mount',shape:'box',position:[0,.25,0],size:[.7,.5,.55],color:'#333333'},
      {id:'Axle',shape:'group',position:[0,.86,0],size:[1,1,1],color:'#334499',collision:false},
      {id:'Wheel',parent:'Axle',shape:'box',position:[.18,0,0],size:[.56,.13,.15],color:'#ddaa55'}],
    motions:[{id:'wheel',node:'Axle',type:'revolute',axis:[0,1,0],limits:[0,1.2],open:1,mass:1,stiffness:160,damping:20}]};
  const r={...recipe,id:'cycle_colour',steps:['open','close'].map(name=>({slot:'device',source:'asset',name,partName:'wheel'}))};
  const plugin={objects:[{id,asset:wheel,position:[12,0,2.63],purposes:[{need:'enjoyment',recipe:r.id,version:r.version}]}],
    recipes:[{recipe:r,criteria:[{...criteria[0],id:'aligned',partName:'wheel',capability:'CLOSE'}]}],
    authorize:({actor,target})=>actor===peer&&target===id};
  await fixture(id,false,async open=>open(async host=>{
    await host.wake(p);
    const event=host.observe(b).peerState.history.at(-1);
    expect(event,JSON.stringify(event)).toMatchObject({action:'use:colour_viewer:cycle_colour@1.0.0',status:'verified'});
    expect(new Set(event.use.jobs).size).toBe(2);
    expect(host.observe(p).autonomy.history.at(-1).action).not.toBe(event.action);
    expect(JSON.stringify(host.observe(player))).not.toContain('cycle_colour');
  }),{plugin,policy:'duo'});
},30000);

it('never inspects a denied object or executes a forged/stale selection',async()=>{
  let inspected=0,described=0,dispatch=0,permission=false;
  const scene={observeAgents:()=>({observations:[{actorId:actor,view:'actor',status:'observed',observations:[{id:'box',distance:1,visibility:'visible'}]}]}),
    inspect:()=>{inspected++;return {purposes:[purpose],capabilities:[{source:'asset',name:'open',partName:'guide',executor:'interaction',available:true}]};},
    getLifecycleState:()=> 'ready',interact(){dispatch++;throw Error('unexpected');}};
  bindManagedHost(scene,{events:{on:()=>()=>{}},store:{has:()=>true,get:()=>{described++;return {
    purposes:[purpose],manifest:{id:'box',actions:['open'],parts:{guide:{actions:['open'],targets:{open:.5}}}}
  };}}});
  const service=residentAffordances({recipes:[{recipe,criteria}],authorize:()=>permission,needLevel:()=>90});
  expect(service.rank(scene,actor,initial(),0)).toEqual([]);expect(inspected).toBe(0);expect(described).toBe(0);
  permission=true;expect(service.rank(scene,actor,{...initial(),energy:25},0)).toEqual([]);
  expect(service.rank(scene,actor,initial(),0)[0].action).toBe(action('box'));
  expect((await service.execute(scene,actor,action('other'))).verified).toBe(false);
  permission=false;expect((await service.execute(scene,actor,action('box'))).verified).toBe(false);
  permission=true;
  const before=inspected;
  for(const override of [{actorId:'other'},{view:'diagnostic'},{status:'actor-inactive'}]){
    const wrong={...scene,observeAgents:()=>({observations:[{...scene.observeAgents().observations[0],...override}]})};
    expect(service.rank(wrong,actor,initial(),0)).toEqual([]);
    expect((await service.execute(wrong,actor,action('box'))).verified).toBe(false);
  }
  expect(inspected).toBe(before);expect(inspected).toBe(0);
  expect(dispatch).toBe(0);
});
it('bounds dynamic memory independently of the number of objects; legacy keys and strict history survive',()=>{
  let state=advance(initial(),0,{action:'home',source:'rule'},true);
  for(let i=0;i<75;i++)state=advance(state,i+1,{action:action('item'+i),source:'rule',use:{verified:true,jobs:['verified-job']}},true);
  expect(Object.keys(state.memory.milestones)).toHaveLength(65);
  expect(state.memory.milestones.home).toBe(0);
  expect(state.memory.milestones[action('item0')]).toBeUndefined();
  expect(residentState.safeParse({...state,history:[{minute:0,action:'use:anything',source:'rule',status:'verified'}]}).success).toBe(false);
});
