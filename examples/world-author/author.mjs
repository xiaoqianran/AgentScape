import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdtemp,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {Group,Mesh,BoxGeometry,MeshStandardMaterial,HemisphereLight,DirectionalLight} from 'three';
import {AgentScape,EnvironmentPlugins,compileSkillRecipe,inspectSkillRecipeCriteria,runSkillRecipe} from 'agentscape3d-engine';

const installed=(await realpath(fileURLToPath(import.meta.resolve('agentscape3d-engine')))).replaceAll('\\','/');
assert.ok(installed.endsWith('/node_modules/agentscape3d-engine/dist/node.js'),'Use the installed public Engine package, not a repository alias');

// Everything below is authored content or an explicit trusted host policy.
// Both worlds use one installed provider. Neither save contains executable code.
const providerId='courtyard-pavilion',version=1;
const sha256=createHash('sha256').update(await readFile(new URL(import.meta.url))).digest('hex');
const environment={type:'provider',id:providerId,version,sha256};
let installations=0;
function pavilion(){
  installations++;
  const root=new Group(),colliders=[];
  const block=(size,position,color)=>{
    const mesh=new Mesh(new BoxGeometry(...size),new MeshStandardMaterial({color}));mesh.position.fromArray(position);root.add(mesh);
    colliders.push({shape:'box',halfExtents:size.map(n=>n/2),translation:position});return mesh;
  };
  const floor=block([24,.24,24],[0,-.12,0],0x748777);
  block([.4,2.4,6],[-9,1.2,0],0x926f53);block([.4,2.4,6],[9,1.2,0],0x926f53);
  block([3,.7,.6],[0,.35,-10],0x557366);
  root.add(new HemisphereLight(0xdce9ed,0x5d574d,2));
  const sun=new DirectionalLight(0xffe4ba,2.2);sun.position.set(-4,8,5);root.add(sun);
  return {id:providerId,root,floor,colliders,layout:{bounds:{min:[-11,-11],max:[11,11]},groundY:0,margin:1},
    camera:{position:[7,5,9],target:[0,0,-1]},rendering:{background:0xadc6cd,exposure:1},
    dispose(){root.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});}};
}
const plugins=new EnvironmentPlugins().register(providerId,{version,sha256,create:pavilion});
const component=(id,shape,position,size,color,parent=null,collision=true)=>({id,shape,position,size,color,parent,collision});
const box=(id,p,s,c,parent=null)=>component(id,'box',p,s,c,parent);
const slideDraft={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Cedar shade lift',type:'cedar_shade_lift',
  components:[
    box('Foot',[0,.1,0],[.9,.2,.8],'#5e7865'),
    box('Upright',[-.4,.85,0],[.12,1.3,.12],'#74563e'),
    component('Lift','group',[0,.9,0],[1,1,1],'#abc2a2',null,false),
    box('Canopy',[0,0,0],[.58,.12,.60],'#a6c7a6','Lift'),
    box('Handle',[0,0,.34],[.14,.10,.08],'#edc18c','Lift')
  ],
  motions:[{id:'adjuster',node:'Lift',type:'prismatic',axis:[0,1,0],limits:[0,.6],open:.5,mass:1,friction:.4,stiffness:600,damping:30}]
};
const dialDraft={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Brass signal indicator',type:'brass_signal_indicator',
  components:[
    box('Foot',[0,.08,0],[.9,.16,.9],'#3f5263'),
    component('Pedestal','cylinder',[0,.46,0],[.3,.60,.3],'#546979'),
    component('Dial','cylinder',[0,.92,0],[.9,.10,.9],'#253a46'),
    component('Pivot','group',[0,1.08,0],[1,1,1],'#cfab65',null,false),
    component('Spindle','cylinder',[0,0,0],[.12,.10,.12],'#d4bc7d','Pivot'),
    box('Pointer',[.25,0,0],[.48,.06,.09],'#daae62','Pivot'),
    component('Tip','sphere',[.50,0,0],[.09,.09,.09],'#eee2b7','Pivot')
  ],
  motions:[{id:'adjuster',node:'Pivot',type:'revolute',axis:[0,1,0],limits:[0,1.4],open:1.2,mass:1,friction:.6,stiffness:80,damping:12}]
};
const openDocument={schema:'agentscape.skill-recipe',schemaVersion:1,id:'demonstrate_adjuster',version:'1.0.0',
  description:'Bring the instrument to its observation stop.',slots:['device'],
  steps:[{slot:'device',source:'asset',name:'open',partName:'adjuster'}]};
const criterion=capability=>[{id:'actual-motion',kind:'interaction-verified',targetId:'device',capability,
  source:'physical-articulation',partName:'adjuster'}];
// The trusted host selects the acceptance independently of proposed recipe data.
const opening=compileSkillRecipe(openDocument,criterion('OPEN'));
const closing=compileSkillRecipe({...openDocument,id:'reset_adjuster',steps:[{...openDocument.steps[0],name:'close'}]},criterion('CLOSE'));
const purpose={need:'curiosity',recipe:opening.recipe.id,version:opening.recipe.version};
const point={id:'operator',position:[-1.25,0,0],forward:[1,0,0]};
let recipeInstalled=true;
const hasPurposeRecipe=({recipe,version})=>recipeInstalled&&recipe===purpose.recipe&&version===purpose.version;
const host={plugins,hasPurposeRecipe};
const worlds=[
  {name:'Cedar reading garden',actor:'gardener',device:'canopy',draft:slideDraft,position:[-3,0,-4],actorStart:[-3,0,1],
    rotation:[0,0,0,1],threshold:.4,decor:[['reading_chair','chair',[-6,0,-1]],['garden_desk','table',[-5,0,3]]]},
  {name:'Harbor signal study',actor:'signal_reader',device:'indicator',draft:dialDraft,position:[3,0,-4],actorStart:[3,0,1],
    rotation:[0,Math.SQRT1_2,0,Math.SQRT1_2],threshold:.9,decor:[['chart_table','table',[6,0,2]],['chart_chair','chair',[6,0,4]]]}
];
const project=(w,env=environment)=>({schema:'agentscape.scene-project',schemaVersion:3,name:w.name,environment:env,objects:[
  {id:w.actor,asset:'builtin://agent',level:'physical',transform:{position:w.actorStart}},
  ...w.decor.map(([id,asset,position])=>({id,asset:'builtin://'+asset,level:'physical',transform:{position}}))
]});
const bindings=w=>({device:w.device});
const authored=w=>({id:w.device,asset:w.draft,level:'interactive',purposes:[purpose],interactionPoints:[point],
  transform:{position:w.position,quaternion:w.rotation}});
async function waitJob({scene,job,signal}){
  for(let i=0;i<3600&&scene.getJob(job.id).status==='running';i++){
    signal?.throwIfAborted();scene.step();
    if(i%12===0)await yieldTurn();else await Promise.resolve();
  }
}
const coordinate=(scene,w)=>scene.inspect(w.device,{actor:w.actor}).actions.find(a=>a.action==='open'&&a.partName==='adjuster').state.coordinate;
const stance=(scene,w)=>scene.inspect(w.device,{actor:w.actor}).interactionPoints[0].world.position;
const assertNoMutation=(scene,before)=>assert.deepEqual({revision:scene.observe().revision,objects:scene.snapshot().objects},before);
const observeState=scene=>({revision:scene.observe().revision,objects:scene.snapshot().objects});
const grant=(w,enabled)=>({actor,target,request})=>enabled&&recipeInstalled&&actor===w.actor&&target===w.device&&
  (!request||request.source==='asset'&&request.partName==='adjuster'&&['open','close'].includes(request.name));
const run=(scene,w,compiled,enabled)=>runSkillRecipe(scene,compiled,{actor:w.actor,bindings:bindings(w),authorize:grant(w,enabled),requirePhysics:true,waitJob});
async function prove(scene,w){
  for(let i=0;i<30;i++)scene.step();
  const view=scene.observeAgents({actorIds:[w.actor],view:'actor'}).observations[0];
  assert.ok(view.observations?.some(o=>o.id===w.device),'Actor cannot see the device');
  assert.deepEqual(scene.inspect(w.device,{actor:w.actor}).purposes,[purpose]);
  assert.equal(inspectSkillRecipeCriteria(scene,opening,bindings(w)).verification.status,'unverified');
  const before=observeState(scene);
  recipeInstalled=false;
  try{
    const disabled=await run(scene,w,opening,true);assert.equal(disabled.value.reason,'SKILL_RECIPE_FORBIDDEN');assert.equal(disabled.value.steps.length,0);assertNoMutation(scene,before);
  }finally{recipeInstalled=true;}
  const denied=await run(scene,w,opening,false);
  assert.equal(denied.value.reason,'SKILL_RECIPE_FORBIDDEN');assert.equal(denied.value.steps.length,0);assertNoMutation(scene,before);
  const result=await run(scene,w,opening,true);
  assert.equal(result.outcome.physicsVerified,true,JSON.stringify(result));
  assert.equal(result.value.steps.length,1);assert.ok(coordinate(scene,w)>w.threshold);
  assert.equal(inspectSkillRecipeCriteria(scene,opening,bindings(w)).verification.status,'verified');
  const actual=scene.inspectPhysics({id:w.actor}).position,p=stance(scene,w);
  assert.ok(Math.hypot(actual[0]-p[0],actual[2]-p[2])<.35,JSON.stringify({actual,p}));
  return {world:w.name,device:w.device,position:actual,point:p,coordinate:coordinate(scene,w),job:result.value.steps[0].jobId};
}
async function reopen(dir){
  for(const [index,w] of worlds.entries()){
    const bundle=JSON.parse(await readFile(join(dir,index+'.json'),'utf8'));
    await assert.rejects(AgentScape.open({bundle}),{code:'WORLD_PLUGIN_UNAVAILABLE'});
    const scene=await AgentScape.open({bundle,...host});
    try{
      assert.deepEqual(scene.snapshot().metadata.environmentProvider,{plugin:providerId,version,sha256});
      assert.deepEqual(scene.inspect(w.device,{actor:w.actor}).purposes,[purpose]);
      const expected=JSON.parse(await readFile(join(dir,index+'.proof.json'),'utf8'));
      const opened=coordinate(scene,w);assert.ok(opened>w.threshold);assert.ok(Math.abs(opened-expected.coordinate)<1e-6);
      // Historical verification for the previous process is intentionally not
      // a fresh receipt. Reopening never recreates a role grant.
      assert.equal(inspectSkillRecipeCriteria(scene,opening,bindings(w)).verification.status,'unverified');
      const before=observeState(scene),denied=await run(scene,w,closing,false);
      assert.equal(denied.value.reason,'SKILL_RECIPE_FORBIDDEN');assertNoMutation(scene,before);
      // Restored motors resume their real settling; advance the fixed clock before new work.
      for(let i=0;i<120;i++)scene.step();
      const closed=await run(scene,w,closing,true);
      assert.equal(closed.outcome.physicsVerified,true,JSON.stringify(closed));assert.ok(Math.abs(coordinate(scene,w))<.05);
      if(index===1)assert.ok(coordinate(scene,{...w,device:'transfer_canopy'})>.4,'Independent transferred device must stay open');
      console.log(JSON.stringify({reopened:w.name,pid:process.pid,opened,closed:coordinate(scene,w),job:closed.value.steps[0].jobId}));
    }finally{scene.close();}
  }
}
async function author(){
  let a,b;
  const dir=await mkdtemp(join(tmpdir(),'agentscape-author-bundles-'));
  try{
    await assert.rejects(AgentScape.open({project:project(worlds[0])}),{code:'WORLD_PLUGIN_UNAVAILABLE'});
    await assert.rejects(AgentScape.open({project:project(worlds[0],{...environment,version:2}),...host}),{code:'WORLD_PLUGIN_VERSION_UNAVAILABLE'});
    await assert.rejects(AgentScape.open({project:project(worlds[0],{...environment,sha256:'0'.repeat(64)}),...host}),{code:'WORLD_PLUGIN_INTEGRITY_MISMATCH'});
    assert.equal(installations,0,'Invalid dependencies must fail before factory');
    a=await AgentScape.open({project:project(worlds[0]),...host});b=await AgentScape.open({project:project(worlds[1]),...host});
    for(const [scene,w] of [[a,worlds[0]],[b,worlds[1]]])assert.equal((await scene.addModel(authored(w))).status,'succeeded');
    const capture=(await a.prefab({operation:'capture',name:'Portable canopy',ids:[worlds[0].device]})).value;
    assert.equal(capture.schemaVersion,3);assert.deepEqual(capture.members[0].purposes,[purpose]);assert.deepEqual(capture.members[0].interactionPoints,[point]);
    const copy={prefab:capture,instanceId:'transfer',transform:{position:[-4,0,-2],quaternion:[0,Math.sin(Math.PI/8),0,Math.cos(Math.PI/8)]}};
    const before=observeState(b),missing=await b.prefab({operation:'preflight',...copy});
    assert.equal(missing.value.canInstantiate,false);assert.equal(missing.value.members[0].assetStatus,'missing');
    await assert.rejects(b.prefab({operation:'instantiate',...copy}),{code:'ASSET_UNAVAILABLE'});assertNoMutation(b,before);
    // Explicitly admit the author's local asset in the target host. There is
    // no implicit fetch, install, or approval in the prefab.
    await b.addModel({id:'catalog_canopy',asset:slideDraft,position:[-7,0,5]});
    const ready=await b.prefab({operation:'preflight',...copy});
    assert.equal(ready.value.canInstantiate,true);assert.equal(ready.value.members[0].purposes[0].status,'available');
    assert.equal(ready.value.authorization,'unchecked');
    recipeInstalled=false;
    assert.equal((await b.prefab({operation:'preflight',...copy})).value.members[0].purposes[0].status,'missing');
    recipeInstalled=true;
    const wrong=structuredClone(capture);wrong.members[0].purposes[0].version='2.0.0';
    assert.equal((await b.prefab({operation:'preflight',...copy,prefab:wrong})).value.members[0].purposes[0].status,'missing');
    await b.prefab({operation:'instantiate',...copy,expectedRevision:ready.revision});
    const transferred='transfer_'+worlds[0].device;
    assert.deepEqual(b.inspect(transferred,{actor:worlds[1].actor}).purposes,[purpose]);
    assert.deepEqual(b.inspect(transferred,{actor:worlds[1].actor}).interactionPoints[0].position,point.position);
    const denied=await run(b,{...worlds[1],device:transferred},opening,false);
    assert.equal(denied.value.steps.length,0);assert.equal(denied.value.reason,'SKILL_RECIPE_FORBIDDEN');
    const proofs=[await prove(a,worlds[0]),await prove(b,worlds[1])];
    const transfer={...worlds[1],device:transferred,threshold:.4};
    assert.ok(Math.abs(coordinate(b,transfer))<.05,'Source joint does not change its copied instance');
    const p=stance(b,transfer);
    await b.addModel({id:'closed_access',level:'physical',position:p,asset:{
      schema:'agentscape.asset-recipe',schemaVersion:1,id:'access_barrier',
      parts:[{id:'barrier',geometry:{type:'box',size:[1.4,2,1.4]},position:[0,1,0]}],
      capabilities:{level:'physical',physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.7,1,.7],translation:[0,1,0]}]}}
    }});
    const blocked=await run(b,transfer,opening,true);
    assert.equal(blocked.outcome.verified,false);assert.ok(Math.abs(coordinate(b,transfer))<.05);
    await b.remove({id:'closed_access'});
    const transferredUse=await run(b,transfer,opening,true);
    assert.equal(transferredUse.outcome.physicsVerified,true,JSON.stringify(transferredUse));
    proofs.push({world:transfer.name,device:transfer.device,coordinate:coordinate(b,transfer),job:transferredUse.value.steps[0].jobId,blocked:blocked.value.reason});
    assert.ok(coordinate(a,worlds[0])>worlds[0].threshold);
    for(const [index,[scene,w]] of [[a,worlds[0]],[b,worlds[1]]].entries()){
      const bundle=(await scene.save()).value;
      assert.equal(bundle.project.schemaVersion,3);assert.equal(bundle.snapshot.schemaVersion,3);
      await writeFile(join(dir,index+'.json'),JSON.stringify(bundle));
      await writeFile(join(dir,index+'.proof.json'),JSON.stringify({coordinate:coordinate(scene,w)}));
    }
    console.log(JSON.stringify({authored:proofs,pid:process.pid,provider:environment,crossWorldPrefab:transferred,installations}));
    execFileSync(process.execPath,[fileURLToPath(import.meta.url),'--reopen',dir],{cwd:dirname(fileURLToPath(import.meta.url)),stdio:'inherit'});
  }finally{
    a?.close();b?.close();await rm(dir,{recursive:true,force:true});
  }
}
if(process.argv[2]==='--reopen')await reopen(process.argv[3]);else await author();
