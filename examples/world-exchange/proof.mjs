import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {FileAssetRepository} from '../../apps/mcp-server/FileAssetRepository.js';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {assetManifests} from '../../modules/asset/registry/manifests/index.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {prefabSchema} from '../../application/scene/ScenePrefab.js';
import {compileSkillRecipe} from '../../application/skills/SkillRecipe.js';
import {recipeIdentity} from '../../apps/life/domain/residents/ResidentInstallations.mjs';
import {residentAffordances} from '../../apps/life/domain/residents/ResidentAffordances.mjs';
import {initial} from '../../apps/life/domain/residents/ResidentRuntime.mjs';

const fail=(code,details)=>Object.assign(new Error(code),{code,details});
const owner='workshop-owner';
const pose=(position,quaternion=[0,0,0,1])=>({position,quaternion,scale:1});
const distance=(a,b)=>Math.hypot(...a.map((n,i)=>n-b[i]));
const model=(id,size,position,color='#63777b',parent=null)=>({id,size,position,color,parent,shape:'box',collision:true});
const pivot=position=>({id:'Pivot',position,size:[1,1,1],color:'#b5a064',shape:'group',collision:false});
const marker={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Workshop measurement placard',type:'measurement_placard',
  components:[model('Base',[.26,.12,.26],[0,.06,0]),model('Post',[.08,.6,.08],[0,.42,0]),
    model('Plate',[.32,.23,.04],[0,.77,0],'#456951')],motions:[]};
const tideDraft={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Dock tide repair indicator',type:'tide_repair_indicator',
  components:[model('Column',[.46,1.3,.44],[0,.65,0]),pivot([0,1.47,0]),
    model('Needle',[.38,.12,.14],[.1,0,0],'#daa344','Pivot')],
  motions:[{id:'needle',node:'Pivot',type:'revolute',axis:[0,1,0],limits:[0,1.2],open:1,mass:1,stiffness:160,damping:20}]};
const sorterDraft={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Valley crate sorting gauge',type:'crate_sorting_gauge',
  components:[model('Column',[.42,1.24,.44],[0,.62,0]),pivot([0,1.39,0]),
    model('Stop',[.24,.15,.24],[0,0,0],'#78a1ae','Pivot')],
  motions:[{id:'stop',node:'Pivot',type:'prismatic',axis:[0,1,0],limits:[0,.6],open:.45,mass:1,stiffness:600,damping:30}]};
const recipe=(id,version,partName)=>({recipe:{schema:'agentscape.skill-recipe',schemaVersion:1,id,version,
  description:'Move the authored mechanical measuring indicator to its working stop.',
  slots:['station'],steps:[{slot:'station',source:'asset',name:'open',partName}]},
  criteria:[{id:'actual-stop',kind:'interaction-verified',targetId:'station',capability:'OPEN',source:'physical-articulation',partName}]});
const tide=recipe('tide_measure','1.0.0','needle'),sorter=recipe('sort_limit','1.2.0','stop');
const ref=entry=>entry.recipe.id+'@'+entry.recipe.version;
const recipeHash=entry=>recipeIdentity(compileSkillRecipe(entry.recipe,entry.criteria)).sha256;
const approvedHashes=new Map([tide,sorter].map(item=>[ref(item),recipeHash(item)]));
const purpose=entry=>[{need:'curiosity',recipe:entry.recipe.id,version:entry.recipe.version}];
const interactionPoints=[{id:'reader',position:[0,0,1.25],forward:[0,0,-1]}];
const layouts={
  harbor:{name:'Tide Harbor repair station',environment:'tide-harbor',actor:'harbor_resident',
    actorPosition:[0,0,9.55],visitorPosition:[2.4,0,3.7],sourceId:'tide_gauge',position:[0,0,7.3],draft:tideDraft,recipe:tide},
  valley:{name:'Valley workshop sorter',environment:'valley-common',actor:'valley_resident',
    actorPosition:[4,0,9.55],visitorPosition:[5.8,0,11.5],sourceId:'sorter',position:[4,0,7.3],draft:sorterDraft,recipe:sorter}
};
const frame=world=>world.world.simulation.snapshot();
const localAsset=ref=>{
  if(typeof ref!=='string'||!/^asset:\/\/sha256\/[a-f0-9]{64}$/.test(ref))throw fail('EXCHANGE_PUBLISHED_ASSET_REQUIRED');
  return 'pa_'+ref.slice('asset://sha256/'.length);
};
function makePolicy(layout,recipes,granted){
  const ids=new Set(granted),authorize=({actor,target})=>actor===layout.actor&&ids.has(target);
  const service=residentAffordances({recipes,authorize,needLevel:()=>90});
  return {actor:layout.actor,recipes,authorize,service,revoke:id=>ids.delete(id),grant:id=>ids.add(id)};
}
async function openWorld(repository,ownerId,layout,policy,{checkpoint,extra=[]}={}){
  const dependencies=checkpoint?.world.objects.map(o=>o.assetId).filter(id=>id.startsWith('pa_'))??[];
  if(checkpoint&&checkpoint.world.objects.some(o=>o.assetId!=='agent'&&!o.assetId.startsWith('pa_')))throw fail('EXCHANGE_PUBLISHED_ASSET_REQUIRED');
  const ids=[...new Set([...dependencies,...extra])];
  // Resolve every owner-scoped immutable dependency before creating a scene.
  await Promise.all(ids.map(id=>repository.get(ownerId,id,{published:true})));
  const assets=createAssetModule({volatile:true,manifests:{agent:structuredClone(assetManifests.agent)},
    compiledStore:repository.compiledStore(ownerId),manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()});
  await repository.attach(ownerId,assets,ids);
  const scene=await openScene({assetModule:assets,hasPurposeRecipe:policy.service.hasRecipe,
    project:{schema:'agentscape.scene-project',schemaVersion:1,name:layout.name,
      environment:{type:'builtin',id:layout.environment},objects:[]}});
  const world=managedHostWorld(scene);
  try{
    if(checkpoint)await world.simulation.restore(checkpoint);
    return {owner:ownerId,layout,policy,scene,world,close:()=>scene.close()};
  }catch(error){scene.close();throw error;}
}
async function publish(world,repository,id,draft,position,content={}){
  const temporary='draft_'+id;
  assert.equal((await world.scene.addModel({id:temporary,asset:draft,position})).status,'succeeded');
  const record=world.world.store.get(temporary),assets=world.world.assetModule;
  const item=await repository.saveProjectAsset(world.owner,{definition:draft,manifest:record.manifest,bytes:await assets.readAssetBytes(record.assetId)});
  await repository.publish(world.owner,item.manifest.id);
  await repository.attach(world.owner,assets,[item.manifest.id]);
  await world.scene.remove({id:temporary});
  assert.equal((await world.scene.addModel({id,asset:'asset://sha256/'+item.build.version,position,...content})).status,'succeeded');
  return item;
}
async function waitJob({scene,job}){
  for(let i=0;i<6000&&scene.getJob(job.id).status==='running';i++){
    scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();
  }
  assert.notEqual(scene.getJob(job.id).status,'running','Job exceeded the authored fixed-step limit');
}
async function navigate(world,position){
  const actor=world.layout.actor,job=world.scene.interact({actor,action:'navigate',position});
  await waitJob({scene:world.scene,job});
  const done=await world.scene.waitJob(job.id);
  assert.equal(done.result.verification.status,'verified',JSON.stringify(done.result));
  assert.ok(distance(world.scene.inspectPhysics({id:actor}).position,position)<.35);
}
const coordinate=(world,id)=>world.scene.inspect(id).actions.find(a=>a.action==='open').state.coordinate;
const verifiedCriterion=(id,entry)=>[{...entry.criteria[0],targetId:id}];
async function use(world,id,entry){
  const {scene,policy}=world,actor=world.layout.actor;
  const anchor=scene.inspect(id,{actor}).interactionPoints[0].world;
  // Approach the authored station from its inward-facing direction, not
  // a hard-coded world-axis offset. Both moves are actual navigation jobs.
  const outside=anchor.position.map((n,i)=>n-anchor.forward[i]*.7);
  await navigate(world,outside);await navigate(world,anchor.position);
  const action='use:'+id+':'+ref(entry);
  assert.ok(policy.service.rank(scene,actor,initial(),0).some(row=>row.action===action),JSON.stringify({action,actor,anchor,position:scene.inspectPhysics({id:actor}).position}));
  assert.equal(policy.authorize({actor:'visitor',target:id}),false);
  assert.equal((await policy.service.execute(scene,'visitor',action,waitJob)).verified,false);
  const outcome=await policy.service.execute(scene,actor,action,waitJob);
  assert.equal(outcome.verified,true,JSON.stringify(outcome));
  assert.equal(scene.verify(verifiedCriterion(id,entry)).value.status,'world-accepted');
  const job=await scene.waitJob(outcome.jobs[0]);
  assert.equal(job.result.outcome.physicsVerified,true);
  return {jobId:outcome.jobs[0],coordinate:coordinate(world,id),anchor:anchor.position};
}
function checkPlacement(staged,instances){
  const physics=staged.world.physics,backend=physics.backend;
  if(!physics.solverEnabled||!backend.hasCapability('collision'))throw fail('EXCHANGE_COLLISION_UNAVAILABLE');
  backend.syncSceneQueries(physics.world);
  for(const {id} of instances){
    const entry=physics.entries.get(id);
    if(!entry?.body)throw fail('EXCHANGE_COLLISION_UNAVAILABLE');
    const bodies=[entry.body,...[...entry.parts.values()].map(part=>part.body)];
    for(const body of bodies){
      const colliders=backend.colliders(body);
      if(!colliders.length)throw fail('EXCHANGE_COLLISION_UNAVAILABLE');
      for(const collider of colliders)for(const hit of backend.penetrations(physics.world,collider)){
        if(physics.provenanceOfCollider(hit.other)?.objectId===id)continue;
        if(!Number.isFinite(hit.distance)||hit.distance<-.005)throw fail('EXCHANGE_PLACEMENT_BLOCKED',{id,
          source:physics.provenanceOfCollider(collider),target:physics.provenanceOfCollider(hit.other),distance:hit.distance});
      }
    }
  }
}
// Trusted *example* host transaction. A prepared destination is independent,
// so neither a failed attachment nor a physically blocked placement can leak
// into the existing runtime or its durable checkpoint. Generic prefab editor
// admission remains unchanged and does not promise collision-free placement.
export async function stageExchange(repository,current,{ownerId,prefab,instanceId,transform,policy}){
  if(ownerId!==current.owner)throw fail('EXCHANGE_OWNER_MISMATCH');
  if(policy.actor!==current.layout.actor)throw fail('EXCHANGE_GRANT_REQUIRED');
  const document=prefabSchema.parse(prefab);
  const approved=new Map(policy.recipes.map(entry=>[ref(entry),{digest:recipeHash(entry),recipe:entry.recipe}]));
  for(const member of document.members){
    const target=instanceId+'_'+member.id,actor=policy.actor;
    for(const p of member.purposes??[]){
      const key=p.recipe+'@'+p.version,entry=approved.get(key);
      if(!entry||entry.digest!==approvedHashes.get(key))throw fail('EXCHANGE_RECIPE_UNAVAILABLE');
      if(!policy.authorize({actor,target,request:null})||entry.recipe.steps.some(({slot,...request})=>
        !policy.authorize({actor,target,request:{action:'invoke',actor,target,...request}})))throw fail('EXCHANGE_GRANT_REQUIRED');
    }
  }
  const ids=document.members.map(member=>localAsset(member.asset));
  const intent={prefab:document,instanceId,transform};
  const checkpoint=frame(current),revision=current.scene.getRevision();
  const staged=await openWorld(repository,ownerId,current.layout,policy,{checkpoint,extra:ids});
  try{
    const preview=await staged.scene.prefab({operation:'preflight',...intent});
    if(!preview.value.canInstantiate||preview.value.members.some(member=>member.purposes.some(p=>p.status!=='available')))
      throw fail('EXCHANGE_PREFLIGHT_REJECTED');
    const result=await staged.scene.prefab({operation:'instantiate',...intent,expectedRevision:staged.scene.getRevision(),requestId:randomUUID()});
    if(result.status!=='succeeded')throw fail('EXCHANGE_PREFAB_REJECTED');
    checkPlacement(staged,result.value.instances);
    for(const item of result.value.instances){
      const member=document.members.find(m=>m.id===item.memberId);
      assert.equal(staged.world.store.get(item.id).assetId,localAsset(member.asset));
    }
    if(current.scene.getLifecycleState()==='closed'||current.scene.getRevision()!==revision||
      current.world.simulation.tick!==checkpoint.clock.tick)throw fail('EXCHANGE_TARGET_CHANGED');
    return staged;
  }catch(error){staged.close();throw error;}
}

export async function proveWorldExchange(directory){
  installHeadlessAssetIO();
  const repository=new FileAssetRepository(join(directory,'library'));
  const files=Object.fromEntries(Object.keys(layouts).map(key=>[key,ownerSnapshotFile(join(directory,'worlds'),
    {kind:'world-exchange',worldId:key,actorId:owner,maxBytes:1048576})]));
  const live=new Map();let selected='harbor',staged;
  const policyFor=(key,entries,grants)=>makePolicy(layouts[key],entries,grants);
  const save=key=>files[key].write(frame(live.get(key)));
  const choose=key=>{assert.ok(live.has(key));selected=key;return live.get(selected);};
  const current=()=>live.get(selected);
  const snapshot=world=>({frame:frame(world),revision:world.scene.getRevision(),registry:world.world.assetModule.registry.listManifests()});
  async function unchanged(key,fn,code){
    const old=live.get(key),before=snapshot(old),disk=await files[key].read();
    let rejected;
    await assert.rejects(fn,error=>{rejected=error;return code===undefined||error.code===code||error.message===code;});
    assert.deepEqual(snapshot(old),before);assert.deepEqual(await files[key].read(),disk);return rejected;
  }
  const captures={},origins={},published={};
  const importIds={harbor:'from_valley_sorter',valley:'from_harbor_tide_gauge'};
  const originRecipes={harbor:tide,valley:sorter};
  try{
    for(const [key,layout] of Object.entries(layouts)){
      const policy=policyFor(key,[layout.recipe],[layout.sourceId]);
      const world=await openWorld(repository,owner,layout,policy);live.set(key,world);
      await world.scene.addModel({id:layout.actor,asset:'builtin://agent',position:layout.actorPosition});
      // A separate observer has no grant; actor scope is not inferred from content.
      await world.scene.addModel({id:'visitor',asset:'builtin://agent',position:layout.visitorPosition});
      published[key]=await publish(world,repository,layout.sourceId,layout.draft,layout.position,
        {purposes:purpose(layout.recipe),interactionPoints});
      await publish(world,repository,'placard',marker,layout.position.map((v,i)=>v+(i===0?-.85:0)));
      for(let i=0;i<30;i++)world.scene.step();
      origins[key]=await use(world,layout.sourceId,layout.recipe);
      assert.ok(origins[key].coordinate>(key==='harbor'?.85:.35));
      // The source keeps a typed real action result and unrelated private
      // author data; the portable group captures neither.
      world.world.store.get(layout.sourceId).state.privateMemo='source-only-'+key;
      const captured=await world.scene.prefab({operation:'capture',name:layout.name,ids:[layout.sourceId,'placard']});
      captures[key]=captured.value;assert.equal(captured.value.schemaVersion,3);
      assert.deepEqual(captured.value.members[0].interactionPoints,interactionPoints);
      assert.deepEqual(captured.value.members[0].purposes,purpose(layout.recipe));
      assert.ok(!JSON.stringify(captured.value).includes('source-only'));
      assert.ok(!JSON.stringify(captured.value).includes(origins[key].jobId));
      assert.equal(captured.value.members[0].asset,'asset://sha256/'+published[key].build.version);
      await save(key);
    }

    // Both runtimes really exist at once; the host chooses which one to step.
    choose('harbor');const hTick=current().world.simulation.tick,vTick=live.get('valley').world.simulation.tick;
    for(let i=0;i<17;i++)current().scene.step();
    assert.equal(current().world.simulation.tick,hTick+17);assert.equal(live.get('valley').world.simulation.tick,vTick);
    choose('valley');for(let i=0;i<29;i++)current().scene.step();
    assert.equal(current().world.simulation.tick,vTick+29);assert.equal(live.get('harbor').world.simulation.tick,hTick+17);
    const yaw=[0,Math.SQRT1_2,0,Math.SQRT1_2],valleyPose=pose([9,.09,-8.6],yaw);
    const valleyPolicy=policyFor('valley',[sorter,tide],[layouts.valley.sourceId,importIds.valley]);
    const forward={ownerId:owner,prefab:captures.harbor,instanceId:'from_harbor',transform:valleyPose,policy:valleyPolicy};
    const missing=await current().scene.prefab({operation:'preflight',prefab:captures.harbor,instanceId:'from_harbor',transform:valleyPose});
    assert.equal(missing.value.canInstantiate,false);
    assert.equal(missing.value.members[0].assetStatus,'missing');
    assert.equal(missing.value.members[0].purposes[0].status,'missing');
    const invalid=structuredClone(captures.harbor);invalid.members[1].asset='asset://sha256/'+'f'.repeat(64);
    await unchanged('valley',()=>stageExchange(repository,current(),{...forward,prefab:invalid}),'ENOENT');
    await unchanged('valley',()=>stageExchange(repository,current(),{...forward,ownerId:'other-owner'}),'EXCHANGE_OWNER_MISMATCH');
    await assert.rejects(repository.get('other-owner',published.harbor.manifest.id,{published:true}));
    await unchanged('valley',()=>stageExchange(repository,current(),{...forward,policy:policyFor('valley',[sorter],[importIds.valley])}),'EXCHANGE_RECIPE_UNAVAILABLE');
    const altered=structuredClone(tide);altered.recipe.description+=' Substituted same version.';
    await unchanged('valley',()=>stageExchange(repository,current(),{...forward,policy:policyFor('valley',[sorter,altered],[importIds.valley])}),'EXCHANGE_RECIPE_UNAVAILABLE');
    await unchanged('valley',()=>stageExchange(repository,current(),{...forward,policy:policyFor('valley',[sorter,tide],[])}),'EXCHANGE_GRANT_REQUIRED');
    await unchanged('valley',()=>stageExchange(repository,current(),{...forward,policy:{...valleyPolicy,
      authorize:query=>query.request===null&&valleyPolicy.authorize(query)}}),'EXCHANGE_GRANT_REQUIRED');
    const forbidden=structuredClone(captures.harbor);forbidden.members[0].state={approved:true};
    await unchanged('valley',()=>stageExchange(repository,current(),{...forward,prefab:forbidden}));
    // Actual integrity failure in the owner repository. Restore original exact
    // bytes before continuing, even if the expected rejection fails.
    const assetFile=join(repository.target(owner,'assets',published.harbor.manifest.id),'asset.glb');
    const bytes=await readFile(assetFile),bad=Buffer.from(bytes);bad[bad.length-1]^=1;
    try{
      await writeFile(assetFile,bad);
      await unchanged('valley',()=>stageExchange(repository,current(),forward),'STORAGE_INTEGRITY_FAILED');
    }finally{await writeFile(assetFile,bytes);}
    const placementRejected=await unchanged('valley',()=>stageExchange(repository,current(),{...forward,
      transform:pose(layouts.valley.position,yaw)}),'EXCHANGE_PLACEMENT_BLOCKED');
    assert.ok(placementRejected.details.distance<-.005);assert.equal(placementRejected.details.target.objectId,'sorter');
    const sourceBefore=frame(live.get('harbor')),targetBefore=frame(current()),oldValley=current();
    staged=await stageExchange(repository,current(),forward);
    assert.deepEqual(frame(live.get('harbor')),sourceBefore);
    assert.equal(staged.world.simulation.tick,targetBefore.clock.tick);
    assert.deepEqual(frame(oldValley),targetBefore);
    assert.ok(Math.abs(coordinate(staged,importIds.valley))<.04);
    assert.equal(staged.world.store.get(importIds.valley).state.privateMemo,undefined);
    assert.notEqual(staged.scene.verify(verifiedCriterion(importIds.valley,tide)).value.status,'world-accepted');
    live.set('valley',staged);staged=null;oldValley.close();
    assert.equal(oldValley.scene.getLifecycleState(),'closed');
    const importedValley=await use(current(),importIds.valley,tide);
    assert.ok(importedValley.coordinate>.85);
    const beforeRevoked=frame(current()),forbiddenAction='use:'+importIds.valley+':'+ref(tide);
    current().policy.revoke(importIds.valley);
    assert.equal((await current().policy.service.execute(current().scene,current().layout.actor,forbiddenAction,waitJob)).verified,false);
    assert.deepEqual(frame(current()),beforeRevoked);current().policy.grant(importIds.valley);
    assert.ok(distance(importedValley.anchor,[10.25,.09,-8.6])<1e-5);
    assert.deepEqual(frame(live.get('harbor')),sourceBefore);
    await save('valley');

    // Reverse transfer: the new sorter version travels from Valley's original
    // authoring group into Harbor, again as a fresh independent device.
    choose('harbor');
    const harborPolicy=policyFor('harbor',[tide,sorter],[layouts.harbor.sourceId,importIds.harbor]);
    const reverse={ownerId:owner,prefab:captures.valley,instanceId:'from_valley',transform:pose([-4.5,0,3],yaw),policy:harborPolicy};
    const valleyBefore=frame(live.get('valley')),oldHarbor=current(),harborBefore=frame(oldHarbor);
    staged=await stageExchange(repository,current(),reverse);
    assert.equal(staged.world.simulation.tick,harborBefore.clock.tick);
    assert.deepEqual(frame(oldHarbor),harborBefore);assert.deepEqual(frame(live.get('valley')),valleyBefore);
    assert.ok(Math.abs(coordinate(staged,importIds.harbor))<.04);
    assert.equal(staged.world.store.get(importIds.harbor).state.privateMemo,undefined);
    live.set('harbor',staged);staged=null;oldHarbor.close();
    assert.equal(oldHarbor.scene.getLifecycleState(),'closed');
    const importedHarbor=await use(current(),importIds.harbor,sorter);
    assert.ok(importedHarbor.coordinate>.35);
    assert.ok(distance(importedHarbor.anchor,[-3.25,0,3])<1e-5);
    assert.deepEqual(frame(live.get('valley')),valleyBefore);
    await unchanged('harbor',()=>stageExchange(repository,current(),reverse),'EXCHANGE_PREFLIGHT_REJECTED');
    await save('harbor');
    assert.notEqual(frame(live.get('harbor')).clock.tick,frame(live.get('valley')).clock.tick);
    const ticks={},coordinates={};
    for(const [key,entry] of Object.entries({harbor:sorter,valley:tide})){
      choose(key);const old=current(),saved=await files[key].read(),expected=coordinate(old,importIds[key]);
      old.close();
      // A fresh host admits assets/recipes but has no inherited live grants.
      const reopenedPolicy=policyFor(key,[tide,sorter],[]);
      const reopened=await openWorld(repository,owner,layouts[key],reopenedPolicy,{checkpoint:saved});
      live.set(key,reopened);ticks[key]=reopened.world.simulation.tick;coordinates[key]=coordinate(reopened,importIds[key]);
      assert.equal(ticks[key],saved.clock.tick);
      assert.ok(Math.abs(coordinates[key]-expected)<.02);
      assert.notEqual(reopened.scene.verify(verifiedCriterion(importIds[key],entry)).value.status,'world-accepted');
      const receipt=key==='harbor'?importedHarbor.jobId:importedValley.jobId;
      assert.throws(()=>reopened.scene.getJob(receipt));
      assert.equal((await reopened.policy.service.execute(reopened.scene,reopened.layout.actor,'use:'+importIds[key]+':'+ref(entry),waitJob)).verified,false);
      assert.equal(reopened.world.store.get(importIds[key]).state.privateMemo,undefined);
      assert.equal(reopened.world.store.get(layouts[key].sourceId).state.privateMemo,'source-only-'+key);
    }
    return {published:Object.fromEntries(Object.entries(published).map(([key,item])=>[key,item.manifest.id])),
      origins,imports:{harbor:importedHarbor,valley:importedValley},ticks,coordinates,sourceUnchanged:true,
      rejectedTransfersPreservedWorld:true,oldReceiptRejected:true,restoredWithoutGrant:true,independentWorlds:true,placementRejection:placementRejected.details};
  }finally{staged?.close();for(const world of live.values())world.close();}
}
