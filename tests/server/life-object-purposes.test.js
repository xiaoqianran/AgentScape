import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {compileSkillRecipe} from '../../application/skills/SkillRecipe.js';
import {recipeIdentity} from '../../apps/life/domain/residents/ResidentInstallations.mjs';
import {assertUseEpisodeScope} from '../../apps/life/domain/residents/ResidentMemory.mjs';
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
const effectFor=(r=recipe,c=criteria)=>({recipe:r.id,version:r.version,recipeSha256:recipeIdentity(compileSkillRecipe(r,c)).sha256,
  policyId:'calibration_v1',requiredCheck:c[0].id,enjoymentDelta:8});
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
const travelStop={id:'fixed_travel_stop',position:[-12.05,.99,2.4],asset:{schema:'agentscape.asset-recipe',schemaVersion:1,id:'lab_stop',parts:[{id:'stop',geometry:{type:'box',size:[.5,.12,.42]}}],capabilities:{level:'physical',physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.25,.06,.21]}]}}}};
async function fixture(id,blocked,test,extra={}){
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'resident-purpose-'));
  const plugin=extra.plugin??{recipes:[{recipe,criteria}],objects:[apparatus(id),...(blocked?[travelStop]:[])],authorize:({actor:a,target})=>a===actor&&target===id};
  if(extra.effects)plugin.effectPolicies=[effectFor()];
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId:'test',actorId:'owner',maxBytes:1048576});
  const open=serve=>withResidentShiftHost({worldId:'test',ownerId:'owner',directory,principal:p,playerPrincipal:player,grants:new Map([[b,'life_resident_b']]),
    now:extra.now??(()=>1700000000000),pollMs:999999,autonomy:{commitments:extra.commitments,policy:extra.policy??'goap',profile:{curiosity:100},peerProfile:{curiosity:0,music:0,sociability:0},affordances:plugin}},serve);
  try{await test(open,disk);}finally{await rm(directory,{recursive:true,force:true});}
}
it.each([['legacy_bench',false],['lumen_bench',true],['prism_table',true]])('ordinary resident autonomously uses %s (effects=%s), survives reopen without replay',async(id,effects)=>{
  await fixture(id,false,async(open,disk)=>{
    let event;
    await open(async host=>{
      await host.wake(p);
      event=host.observe(p).autonomy.history.at(-1);
      expect(event).toMatchObject({action:action(id),source:'rule',status:'verified',use:{verified:true,jobs:[expect.any(String)]}});
      expect(host.observe(p).autonomy).toMatchObject({energy:73,enjoyment:effects?53:45});
      if(effects)expect(event.use.effect).toMatchObject({kind:'resident-game-rule',policyId:'calibration_v1',requested:8,before:45,after:53,actual:8,jobId:event.use.jobs[0]});
      else expect(event.use.effect).toBeUndefined();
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
    await open(async host=>{await host.wake(p);expect(host.observe(p).autonomy.history).toEqual([event]);expect(host.observe(p).autonomy.enjoyment).toBe(effects?53:45);});
  },{effects});
},30000);

it('a successful use cannot spend the policy of a different target with the identical recipe',async()=>{
  const id='spare_bench',other='owned_bench';
  const plugin={objects:[apparatus(id),{...apparatus(other),position:[12,0,2.63]}],recipes:[{recipe,criteria}],
    effectPolicies:[{...effectFor(),target:other}],authorize:q=>q.actor===actor&&q.target===id};
  await fixture(id,false,async open=>open(async host=>{
    await host.wake(p);
    const state=host.observe(p).autonomy,event=state.history.at(-1);
    expect(event).toMatchObject({action:action(id),status:'verified',use:{jobs:[expect.any(String)]}});
    expect(event.use.effect).toBeUndefined();expect(state.enjoyment).toBe(45);
  }),{plugin});
},30000);

it('a physical stop on the same guide records a blocked attempt, never a successful use',async()=>{
  const id='blocked_bench';
  await fixture(id,true,async(open,disk)=>{
    await open(async host=>{
      await host.wake(p);
      expect(host.observe(p).autonomy.history.at(-1)).toMatchObject({action:action(id),status:'blocked',use:{verified:false,reason:'SKILL_RECIPE_STEP_UNVERIFIED',stepReason:expect.any(String)}});
      expect(host.observe(p).autonomy).toMatchObject({energy:85,enjoyment:45});
      expect(host.observe(p).autonomy.history.at(-1).use.effect).toBeUndefined();
    });
    const scene=await openScenePackage((await disk.read()).bundle);
    try{expect(scene.inspect(id,{actor}).actions.find(a=>a.partName==='guide'&&a.action==='open').state.coordinate).toBeLessThan(.2);}
    finally{scene.close();}
  },{effects:true});
},30000);

it('second resident discovers a different rotary mechanism and executes two verified jobs in duo mode',async()=>{
  const id='colour_viewer',peer='life_resident_b';
  const wheel={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Polarizing colour wheel',type:'colour_viewer',
    components:[{id:'Mount',shape:'box',position:[0,.25,0],size:[.7,.5,.55],color:'#333333'},
      {id:'Axle',shape:'group',position:[0,.86,0],size:[1,1,1],color:'#334499',collision:false},
      {id:'Wheel',parent:'Axle',shape:'box',position:[.18,0,0],size:[.56,.13,.15],color:'#ddaa55'}],
    motions:[{id:'wheel',node:'Axle',type:'revolute',axis:[0,1,0],limits:[0,1.2],open:1,mass:1,stiffness:160,damping:20}]};
  const r={...recipe,id:'cycle_colour',steps:['open','close'].map(name=>({slot:'device',source:'asset',name,partName:'wheel'}))};
  const c=[{...criteria[0],id:'aligned',partName:'wheel',capability:'CLOSE'}];
  const plugin={objects:[{id,asset:wheel,position:[12,0,2.63],purposes:[{need:'enjoyment',recipe:r.id,version:r.version}]}],
    recipes:[{recipe:r,criteria:c}],effectPolicies:[effectFor(r,c)],
    authorize:({actor,target})=>actor===peer&&target===id};
  await fixture(id,false,async open=>open(async host=>{
    await host.wake(p);
    const event=host.observe(b).peerState.history.at(-1);
    expect(event,JSON.stringify(event)).toMatchObject({action:'use:colour_viewer:cycle_colour@1.0.0',status:'verified'});
    expect(new Set(event.use.jobs).size).toBe(2);
    expect(event.use.effect).toMatchObject({actual:8,jobId:event.use.jobs[1]});
    expect(host.observe(b).peerState.enjoyment).toBe(53);
    expect(host.observe(p).autonomy.history.at(-1).use?.effect).toBeUndefined();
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
it.each([1,2])('chooses and verifies all distinct members of a visible multi-object recipe (layout %s)',async(side)=>{
  installHeadlessAssetIO();
  const {openScene}=await import('../../application/scene/SceneFacade.js');
  const {coordinate}=await import('../../apps/life/domain/residents/ResidentPair.mjs');
  const r={...recipe,id:'survey_pair',slots:['primary','secondary'],steps:[
    {slot:'primary',source:'asset',name:'open',partName:'guide'},
    {slot:'secondary',source:'asset',name:'open',partName:'guide'}]};
  const c=r.slots.map(slot=>({id:slot+'_raised',kind:'interaction-verified',targetId:slot,capability:'OPEN',partName:'guide',source:'physical-articulation'}));
  const first='bench_front',second='bench_back',decoy='bench_decoy';
  const member=(id,position,slot,group)=>({...apparatus(id),position,purposes:[{...purpose,recipe:r.id,slot,group}]});
  const models=[member(first,side===1?[-.85,0,.9]:[-1.10,0,.5],'primary','layout'),
    member(second,side===1?[.85,0,-.3]:[.60,0,-.7],'secondary','layout'),
    member(decoy,[2.8,0,-1.2],'secondary','decoy'),
    {...member('other_front',[2.6,0,.5],'primary','other'),purposes:[{...purpose,recipe:r.id,slot:'primary',group:'other',need:'enjoyment'}]},
    member('other_back',[3.6,0,-.5],'secondary','other')];
  const scene=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Survey',
    environment:{type:'builtin',id:'monument-hall'},objects:[{id:actor,asset:'builtin://agent',level:'physical',transform:{position:[0,0,4]}}]}});
  try{
    for(const m of models)await scene.addModel(m);
    for(let tick=0;tick<30;tick++)scene.step();
    const grants=new Set([first,second,'other_front','other_back']),service=residentAffordances({recipes:[{recipe:r,criteria:c}],authorize:q=>q.actor===actor&&grants.has(q.target),needLevel:(_s,need)=>need==='curiosity'?95:20});
    const candidate=()=>service.rank(scene,actor,initial(),0);
    const action=candidate()[0]?.action;
    expect(action).toBe('use:'+first+':'+r.id+'@'+r.version+':'+second);
    expect(candidate().map(row=>row.action)).toEqual([action,'use:other_front:survey_pair@1.0.0:other_back']);
    // The same individual privilege cannot execute a fabricated binding or
    // substitute a member with an identical action from a different group.
    expect((await service.execute(scene,actor,action.replace(second,decoy))).verified).toBe(false);
    const poses=()=>[first,second].map(id=>scene.inspect(id).actions.find(a=>a.action==='open'&&a.partName==='guide').state.coordinate);
    const waitJob=async({scene:active=scene,job})=>{
      let done=false;active.waitJob(job.id).then(()=>done=true,()=>done=true);
      for(let i=0;i<6000&&!done;i++){active.step();if(i%12===0)await yieldTurn();else await Promise.resolve();}
      expect(done).toBe(true);
    };
    // Revoke member B between discovery and execution: nothing moves.
    grants.delete(second);
    expect((await service.execute(scene,actor,action,waitJob)).verified).toBe(false);
    expect(poses().every(v=>Math.abs(v)<.05)).toBe(true);
    grants.add(second);candidate();
    // Remove/recreate the same ID and metadata: a saved offer must not
    // authorize the replacement's incarnation.
    await scene.remove({id:second});await scene.addModel(models[1]);
    expect((await service.execute(scene,actor,action,waitJob)).verified).toBe(false);
    expect(poses().every(v=>Math.abs(v)<.05)).toBe(true);
    // Keep a detached fresh fixture for the midway-revocation trial.
    const beforeUse=(await scene.save()).value;
    const ranked=candidate(),selected=ranked[0];
    expect(selected).toMatchObject({action,resource:'object:'+first});
    const pair=[
      {ready:true,state:{history:[]},intent:{ranked:[selected]}},
      {ready:true,state:{history:[]},intent:{ranked:[{action:'use:'+second+':another@1.0.0',resource:'object:'+second},{action:'rest'}]}}
    ];
    expect(coordinate(pair,0)).toEqual([action,'rest']);
    const use=await service.execute(scene,actor,selected.action,waitJob);
    expect(use,JSON.stringify({use,poses:poses()})).toMatchObject({verified:true,jobs:[expect.any(String),expect.any(String)]});
    console.log('MULTISLOT_COORDINATES',side,JSON.stringify(poses()));
    expect(new Set(use.jobs).size).toBe(2);
    expect(poses().every(v=>v>.4)).toBe(true);
    expect((await service.execute(scene,actor,action,waitJob)).verified).toBe(false);
    const scope={scene,actorId:actor,gameMinute:0,worldKey:crypto.randomUUID()};
    const state=advance(initial(),0,{action,source:'rule',use},true,[],0,scope);
    const stored=residentState.parse(JSON.parse(JSON.stringify(state)));
    assertUseEpisodeScope(stored,scope);
    expect(stored.memory.useEpisodes.events[0]).toMatchObject({action,status:'verified',use:{jobs:use.jobs}});
    const saved=(await scene.save()).value;
    expect(saved.project.objects.filter(o=>[first,second].includes(o.id)).map(o=>o.purposes[0].slot)).toEqual(['primary','secondary']);
    const reopened=await openPackage(saved);
    try{
      expect(()=>reopened.getJob(use.jobs[0])).toThrow();
      expect((await service.execute(reopened,actor,action,waitJob)).verified).toBe(false);
    }finally{reopened.close();}
    const interruptedScene=await openPackage(beforeUse);
    try{
      expect(service.rank(interruptedScene,actor,initial(),0)[0]?.action).toBe(action);
      const interrupted=await service.execute(interruptedScene,actor,action,async arg=>{await waitJob(arg);grants.delete(second);});
      expect(interrupted.verified).toBe(false);
      const positions=[first,second].map(id=>interruptedScene.inspect(id).actions.find(a=>a.action==='open'&&a.partName==='guide').state.coordinate);
      expect(positions[0]).toBeGreaterThan(.4);expect(Math.abs(positions[1])).toBeLessThan(.05);
    }finally{interruptedScene.close();grants.add(second);}
  }finally{scene.close();}
},30000);
it('bounds dynamic memory independently of the number of objects; legacy keys and strict history survive',()=>{
  let state=advance(initial(),0,{action:'home',source:'rule'},true);
  for(let i=0;i<75;i++)state=advance(state,i+1,{action:action('item'+i),source:'rule',use:{verified:true,jobs:['verified-job']}},true);
  expect(Object.keys(state.memory.milestones)).toHaveLength(65);
  expect(state.memory.milestones.home).toBe(0);
  expect(state.memory.milestones[action('item0')]).toBeUndefined();
  expect(residentState.safeParse({...state,history:[{minute:0,action:'use:anything',source:'rule',status:'verified'}]}).success).toBe(false);
});

it('does not admit a benefit policy for an unapproved digest, unverified check or out-of-range amount',()=>{
  const base={recipes:[{recipe,criteria}],authorize:()=>true};
  for(const override of [{recipeSha256:'0'.repeat(64)},{requiredCheck:'unknown'},{enjoymentDelta:21},{effect:{energy:100}}])
    expect(()=>residentAffordances({...base,effectPolicies:[{...effectFor(),...override}]})).toThrow('INVALID_RESIDENT_EFFECT_POLICY');
  expect(()=>residentAffordances({...base,effectPolicies:[effectFor(),effectFor()]})).toThrow('INVALID_RESIDENT_EFFECT_POLICY');
});

it.each(['settle','revoke','wrong-actor','wrong-world','wrong-revision','wrong-tick'])('fresh verified use only grants a bounded one-shot effect: %s',async mode=>{
  const id='ticket_bench';
  await fixture(id,false,async(open,disk)=>{
    await open(async()=>{});
    const saved=await disk.read(),scene=await openScenePackage(saved.bundle);
    try{
      const scope={actorId:actor,worldKey:saved.worldKey,gameMinute:0,scene};
      let permitted=true;
      const service=residentAffordances({recipes:[{recipe,criteria}],effectPolicies:[effectFor()],authorize:()=>permitted});
      const use=await service.execute(scene,actor,action(id),async({job})=>{
        let done=false;
        scene.waitJob(job.id).then(()=>done=true,()=>done=true);
        for(let i=0;i<6000&&!done;i++){scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();}
        expect(done).toBe(true);
      },scope);
      expect(use.verified).toBe(true);
      if(mode==='revoke')permitted=false;
      if(mode==='wrong-revision'){
        const revision=scene.getRevision();
        await scene.setTransform({id,transform:{position:[-12.05,0,2.5]}});
        expect(scene.getRevision()).toBeGreaterThan(revision);
      }
      if(mode==='wrong-tick'){
        const tick=scene.inspectPhysics({id}).tick;scene.step();
        expect(scene.inspectPhysics({id}).tick).toBeGreaterThan(tick);
      }
      const actualScope=mode==='wrong-actor'?{...scope,actorId:'life_resident_b'}:
        mode==='wrong-world'?{...scope,worldKey:crypto.randomUUID()}:scope;
      const decision={action:action(id),source:'rule',use};
      const state=advance({...initial(),enjoyment:98},0,decision,true,[],0,actualScope);
      expect(state.enjoyment).toBe(mode==='settle'?100:98);
      if(mode==='settle'){
        expect(state.history[0].use.effect).toMatchObject({requested:8,actual:2,before:98,after:100});
        const corrupted=structuredClone(state);
        corrupted.history[0].use.effect.policyId='altered';
        expect(()=>assertUseEpisodeScope(corrupted,scope)).toThrow('LIFE_MEMORY_HISTORY_MISMATCH');
      }else expect(state.history[0].use.effect).toBeUndefined();
      permitted=true;
      // A runtime ticket is one-shot, even if the previous attempt failed scope checks.
      expect(advance(initial(),0,decision,true,[],0,scope).enjoyment).toBe(45);
      // Serializable receipt is historical data, not a fresh runtime ticket.
      const historical={...decision,use:state.history[0].use};
      const replayed=advance(initial(),0,historical,true,[],0,scope);
      expect(replayed.enjoyment).toBe(45);expect(replayed.history[0].use.effect).toBeUndefined();
    }finally{scene.close();}
  });
},30000);

it('claims two content-defined physical objectives from offers and retains only fresh progress across a day and reopen',async()=>{
  const a='goal_riser',bId='goal_wheel',rw={...recipe,id:'align_rotor',steps:[{...recipe.steps[0],partName:'wheel'}]};
  const cw=[{...criteria[0],id:'aligned',partName:'wheel'}];
  const goal=(id,r,c,min,max)=>({id,recipeSha256:recipeIdentity(compileSkillRecipe(r,c)).sha256,requiredCheck:c[0].id,min,max,days:2});
  const commitments=[goal('level_optics',recipe,criteria,.40,.60),goal('align_filter',rw,cw,.65,1.2)];
  const wheel={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Filter wheel',type:'filter_wheel',
    components:[{id:'Mount',shape:'box',position:[0,.25,0],size:[.7,.5,.55],color:'#333333'},
      {id:'Axle',shape:'group',position:[0,.86,0],size:[1,1,1],color:'#334499',collision:false},
      {id:'Wheel',parent:'Axle',shape:'box',position:[.18,0,0],size:[.56,.13,.15],color:'#ddaa55'}],
    motions:[{id:'wheel',node:'Axle',type:'revolute',axis:[0,1,0],limits:[0,1.2],open:1,mass:1,stiffness:160,damping:20}]};
  const plugin={objects:[apparatus(a),{id:bId,position:[-10.55,0,2.45],asset:wheel,purposes:[{...purpose,recipe:rw.id}]}],
    recipes:[{recipe,criteria},{recipe:rw,criteria:cw}],authorize:q=>q.actor===actor&&[a,bId].includes(q.target)};
  let minute=0,first,other,prior;
  await fixture(a,false,async(open,disk)=>{
    await open(async h=>{
      await h.wake(p);
      const st=h.observe(p).autonomy;
      expect(st.commitments,JSON.stringify(st.history)).toMatchObject({actorId:actor,entries:[{days:1,status:'achieved'}]});
      first=st.commitments.entries[0].id;prior=st.commitments.entries[0].job;
      expect(st.history[0].use.jobs).toContain(prior);
      expect(h.observe(player).autonomy).not.toHaveProperty('commitments');
      expect(h.observe(b)).not.toHaveProperty('autonomy');
      minute=60;await h.wake(p);
      const mid=h.observe(p).autonomy;
      expect(mid.commitments.entries,JSON.stringify(mid.history)).toHaveLength(2);
      other=mid.commitments.entries.at(-1);expect(other.id).not.toBe(first);expect(other).toMatchObject({days:1,status:'achieved'});
      expect(other.job).not.toBe(prior);
    });
    await open(async h=>{
      expect(h.observe(p).autonomy.commitments.entries.find(e=>e.id===first).job).toBe(prior);
      minute=1440;await h.wake(p);
      const st=h.observe(p).autonomy;
      expect(st.commitments.entries,JSON.stringify(st.history)).toHaveLength(2);
      expect(st.commitments.entries.at(-1)).toMatchObject({minute:1440,days:1,status:'already-satisfied'});
      expect(st.commitments.entries.map(e=>e.job).sort()).toEqual([prior,other.job].sort());
    });
    expect((await disk.read()).autonomy.commitments.entries).toHaveLength(2);
  },{plugin,commitments,now:()=>1700000000000+minute*60000});
},60000);


it('replans a blocked commitment across restart/day using another permitted instrument, without rewarding the failed job',async()=>{
  const id='jammed',spare='replacement_rail';let minute=0;
  const def={id:'calibrate_rail',recipeSha256:effectFor().recipeSha256,requiredCheck:'raised',min:.4,max:.6,days:2};
  const plugin={recipes:[{recipe,criteria}],objects:[apparatus(id),travelStop,{...apparatus(spare),position:[-12.25,0,-.25]}],
    authorize:q=>q.actor===actor&&q.target===(minute===0?id:spare)};
  await fixture(id,true,async open=>{
    await open(async h=>{
      await h.wake(p);const st=h.observe(p).autonomy;
      expect(st.history.at(-1)).toMatchObject({action:action(id),status:'blocked'});expect(st.enjoyment).toBe(45);
      expect(st.commitments.entries).toMatchObject([{id:def.id,days:0,status:'blocked'}]);
      expect(st.commitments.entries[0]).not.toHaveProperty('job');
      await h.pause(p,{paused:true,epoch:h.observe(p).epoch});
    });
    minute=1440;
    await open(async h=>{
      await h.wake(p);expect(h.observe(p).autonomy.history).toHaveLength(1);
      await h.pause(p,{paused:false,epoch:h.observe(p).epoch});await h.wake(p);
      const st=h.observe(p).autonomy,e=st.history.at(-1);
      expect(e,JSON.stringify(st.commitments)).toMatchObject({minute,action:action(spare),status:'verified'});
      expect(st.commitments.entries).toMatchObject([{id:def.id,days:1,lastDay:1,status:'achieved',job:e.use.jobs[0]}]);
      expect(st.enjoyment).toBe(45); // physical progress is not a reward policy
    });
  },{plugin,commitments:[def],now:()=>1700000000000+minute*60000});
},60000);
it('does not admit arbitrary goals from a purpose, a stale recipe, an unverified part or a replayed outcome',async()=>{
  const {residentCommitments,checkCommitmentScope}=await import('../../apps/life/domain/residents/ResidentCommitments.mjs');
  const def={id:'calibrate_rail',recipeSha256:effectFor().recipeSha256,requiredCheck:'raised',min:.4,max:.6,days:2};
  const recipes=[{recipe,criteria}],scope={worldKey:crypto.randomUUID(),actorId:actor,gameMinute:0};
  for(const bad of [{...def,recipeSha256:'0'.repeat(64)},{...def,requiredCheck:'declared_by_object'},{...def,callback:'run'}])
    expect(()=>residentCommitments([bad],recipes)).toThrow();
  const goals=residentCommitments([def],recipes);
  expect(goals.settle(initial(),{d:def,status:'achieved',job:crypto.randomUUID()},scope)).toBeUndefined();
  const state={commitments:{...scope,entries:[{minute:1}]}};
  expect(()=>checkCommitmentScope(state,scope)).toThrow('LIFE_COMMITMENT_SCOPE_MISMATCH');
  expect(()=>checkCommitmentScope(state,{...scope,actorId:'different',gameMinute:2})).toThrow('LIFE_COMMITMENT_SCOPE_MISMATCH');
  expect(()=>checkCommitmentScope(state,{...scope,worldKey:crypto.randomUUID(),gameMinute:2})).toThrow('LIFE_COMMITMENT_SCOPE_MISMATCH');
});

it.each(['revoke','replace','control'])('credits only a fresh bound physical job at settlement: %s',async change=>{
  const id='test_sight',scope={worldKey:crypto.randomUUID(),actorId:actor,gameMinute:0};
  const {residentCommitments}=await import('../../apps/life/domain/residents/ResidentCommitments.mjs');
  const recipes=[{recipe,criteria}],def={id:'level_optics',recipeSha256:effectFor().recipeSha256,requiredCheck:'raised',min:.4,max:.6,days:2};
  const goals=residentCommitments([def],recipes);
  await fixture(id,false,async(open,disk)=>{
    await open(async()=>{});
    const s=await openScenePackage((await disk.read()).bundle);
    let granted=true;const grant=q=>granted&&q.target===id&&q.actor===actor;
    const catalog=residentAffordances({recipes,authorize:grant,needLevel:()=>95});
    try{
      const selected=catalog.rank(s,actor,initial(),0)[0];expect(selected.action).toBe(action(id));
      const monitor=goals.begin(s,actor,selected.action,grant,scope);
      try{
        const use=await catalog.execute(s,actor,selected.action,async({job})=>{
          for(let i=0;i<3600&&s.getJob(job.id).status==='running';i++){s.step();if(i%12===0)await yieldTurn();else await Promise.resolve();}
        },scope);
        expect(use.verified).toBe(true);
        const ticket=monitor.finish(use);
        if(change==='revoke')granted=false;
        if(change==='replace'){await s.remove({id});await s.addModel(apparatus(id));}
        const [e]=goals.settle(initial(),ticket,scope).entries;
        expect(e).toMatchObject({days:change==='control'?1:0,status:change==='control'?'achieved':'unknown'});
        expect(goals.settle(initial(),ticket,scope)).toBeUndefined();
      }finally{monitor.dispose();}
    }finally{s.close();}
  });
},30000);
