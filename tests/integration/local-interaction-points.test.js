import {it,expect} from 'vitest';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {openScene} from '../../application/scene/SceneFacade.js';
import {WorldStorage,MemoryWorldBlocks} from '../../sdk/runtime/src/storage.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {compileSkillRecipe,runSkillRecipe} from '../../application/skills/SkillRecipe.js';
import {parseSceneProject} from '../../application/scene/SceneProject.js';

const point={id:'operator',position:[-1.2,0,0],forward:[1,0,0]};
const assets=()=>createAssetModule({volatile:true,gltfLoader:createHeadlessGLTFLoader(),manifestStore:null,libraryStore:null});
const pose=(position,quaternion=[0,0,0,1],scale=1)=>({position,quaternion,scale});
const turn=[0,Math.SQRT1_2,0,Math.SQRT1_2];
const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Optical booth',environment:{type:'builtin',id:'monument-hall'},objects:[]};
const box=(id,position,size,parent=null)=>({id,position,size,parent,shape:'box',color:'#665533'});
const draft={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Local optical comparison bench',type:'spectrum_bench',
  components:[box('Foot',[0,.12,0],[.8,.24,.7]),box('Stand',[-.27,.52,0],[.12,.64,.16]),
    {id:'Guide',shape:'group',position:[0,.8,0],size:[1,1,1],color:'#338899',collision:false},box('LensCell',[0,0,0],[.36,.11,.25],'Guide')],
  motions:[{id:'guide',node:'Guide',type:'prismatic',axis:[0,1,0],limits:[0,.6],open:.5,mass:1,stiffness:600,damping:30}]};
const recipe={schema:'agentscape.skill-recipe',schemaVersion:1,id:'raise_sight',version:'1.0.0',description:'Raise the optical guide.',slots:['device'],steps:[{slot:'device',source:'asset',name:'open',partName:'guide'}]};
const criteria=[{id:'raised',kind:'interaction-verified',targetId:'device',capability:'OPEN',partName:'guide',source:'physical-articulation'}];
const grant=(target)=>({actor:'observer',bindings:{device:target},authorize:({actor,target:id})=>actor==='observer'&&id===target,
  requirePhysics:true,waitJob:async({scene,job})=>{for(let i=0;i<3000&&scene.getJob(job.id).status==='running';i++){scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();}}});
const worldPoint=(scene,id)=>scene.inspect(id).interactionPoints[0].world;
const closeTo=(actual,expected)=>actual.forEach((v,i)=>expect(v).toBeCloseTo(expected[i],5));

it('v1 rejects authored points; v2 validates their bounded geometry and unique IDs',()=>{
  const model={id:'chair',asset:'builtin://chair',level:'physical',interactionPoints:[point],transform:pose([0,0,0])};
  expect(()=>parseSceneProject({...project,objects:[model]})).toThrow();
  expect(parseSceneProject({...project,schemaVersion:2,objects:[model]}).objects[0].interactionPoints).toEqual([point]);
  for(const interactionPoints of [[point,point],[{...point,forward:[0,0,0]}],[{...point,position:[21,0,0]}],[{...point,authorize:true}]]){
    expect(()=>parseSceneProject({...project,schemaVersion:2,objects:[{...model,interactionPoints}]})).toThrow();
  }
});

it('authored optical stands follow independent instances; verified approach and joint use respect blocked stands',async()=>{
  installHeadlessAssetIO();
  const scene=await openScene({project,assetModule:assets()});let reopened;
  const compiled=compileSkillRecipe(recipe,criteria);
  try{
    await scene.addModel({id:'observer',asset:'builtin://agent',position:[0,0,0]});
    await scene.addModel({id:'optics',asset:draft,position:[-3,0,-4],interactionPoints:[point]});
    const {value:prefab}=await scene.prefab({operation:'capture',name:'Optical stand',ids:['optics']});
    expect(prefab.schemaVersion).toBe(3);
    expect(prefab.members[0].interactionPoints).toEqual([point]);
    await expect(scene.prefab({operation:'instantiate',prefab:{...prefab,schemaVersion:2},instanceId:'invalid'})).rejects.toThrow();
    await scene.prefab({operation:'instantiate',prefab,instanceId:'replica',transform:pose([3,0,-4],turn)});
    closeTo(worldPoint(scene,'optics').position,[-4.2,0,-4]);
    closeTo(worldPoint(scene,'replica_optics').position,[3,0,-2.8]);
    closeTo(worldPoint(scene,'replica_optics').forward,[0,0,-1]);
    await scene.history({operation:'undo'});
    expect(scene.observe().objects.some(o=>o.id==='replica_optics')).toBe(false);
    await scene.history({operation:'redo'});
    closeTo(worldPoint(scene,'replica_optics').position,[3,0,-2.8]);
    for(let i=0;i<30;i++)scene.step();
    const denied=await runSkillRecipe(scene,compiled,{...grant('replica_optics'),authorize:()=>false});
    expect(denied.value.reason).toBe('SKILL_RECIPE_FORBIDDEN');
    expect(denied.value.steps).toEqual([]);
    const result=await runSkillRecipe(scene,compiled,grant('replica_optics'));
    expect(result.outcome,JSON.stringify(result.value)).toMatchObject({verified:true,physicsVerified:true});
    expect(result.value.steps[0].evidence.coordinate).toBeGreaterThan(.4);
    const actual=scene.inspectPhysics({id:'observer'}).position;
    expect(Math.hypot(actual[0]-3,actual[2]+2.8)).toBeLessThan(.28);
    expect(scene.inspect('optics',{actor:'observer'}).actions.find(a=>a.action==='open').state.coordinate).toBeLessThan(.05);
    // Cover the other declared stand with a fixed obstruction. A generic stance
    // elsewhere would bypass the declaration and is expressly disallowed.
    await scene.addModel({id:'obstacle',asset:{schema:'agentscape.asset-recipe',schemaVersion:1,id:'stand_block',
      parts:[{id:'wall',geometry:{type:'box',size:[1.5,2,1.5]},position:[0,1,0]}],
      capabilities:{level:'physical',physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.75,1,.75],translation:[0,1,0]}]}}},position:[-4.2,0,-4]});
    const blocked=await runSkillRecipe(scene,compiled,grant('optics'));
    expect(blocked.outcome.verified,JSON.stringify(blocked.value)).toBe(false);
    expect(scene.inspect('optics',{actor:'observer'}).actions.find(a=>a.action==='open').state.coordinate).toBeLessThan(.05);
    // Existing uniform scale support is deliberately separate from articulated scaling.
    await scene.addModel({id:'chair',asset:'builtin://chair',position:[-6,0,3],interactionPoints:[point]});
    await scene.setTransform({id:'chair',transform:pose([-6,0,3],turn,1.5)});
    closeTo(worldPoint(scene,'chair').position,[-6,0,4.8]);
    const bundle=(await scene.save()).value;
    expect(bundle.project.schemaVersion).toBe(2);expect(bundle.snapshot.schemaVersion).toBe(2);
    reopened=await openScenePackage(bundle,{assetModule:assets()});
    closeTo(worldPoint(reopened,'replica_optics').position,[3,0,-2.8]);
    closeTo(worldPoint(reopened,'chair').position,[-6,0,4.8]);
    console.log(JSON.stringify({authoredOptics:{verified:result.outcome.verified,job:result.value.steps[0].jobId,
      displacement:result.value.steps[0].evidence.coordinate,actorPosition:actual,blocked:blocked.value.reason,grant:denied.value.reason}}));
  }finally{reopened?.close();scene.close();}
},60000);

it('streamed v2 world archives retain authored stands on independent built-in instances',async()=>{
  const scene=await openScene({project,assetModule:assets()}),fresh=await openScene({project,assetModule:assets()});
  try{
    await scene.addModel({id:'chair',asset:'builtin://chair',transform:pose([-6,0,3],turn,1.5),interactionPoints:[point]});
    const chunks=[],storage=()=>new WorldStorage(new MemoryWorldBlocks());
    expect((await scene.exportWorld(storage(),{write:bytes=>chunks.push(bytes.slice())})).status).toBe('succeeded');
    async function* archive(){yield* chunks;}
    expect((await fresh.importWorld(storage(),archive())).status).toBe('succeeded');
    closeTo(worldPoint(fresh,'chair').position,[-6,0,4.8]);
    expect(fresh.snapshot().schemaVersion).toBe(2);
  }finally{fresh.close();scene.close();}
},30000);
