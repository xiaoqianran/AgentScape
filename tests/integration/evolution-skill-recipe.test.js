import { it, expect } from 'vitest';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { createSession } from '../../application/createSession.js';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';
import { installHeadlessAssetIO } from '../../apps/mcp-server/HeadlessAssetIO.js';
import { createHeadlessGLTFLoader } from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import { compileSkillRecipe, registerSkillRecipe, runSkillRecipe } from '../../application/skills/SkillRecipe.js';

const mast = {
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Signal measurement mast',type:'measurement_mast',
  components:[
    {id:'Base',shape:'box',position:[0,.15,0],size:[.9,.3,.7],color:'#445566'},
    {id:'Pivot',shape:'group',position:[0,.65,0],size:[1,1,1],color:'#aa7733',collision:false},
    {id:'Receiver',parent:'Pivot',shape:'box',position:[0,0,0],size:[.4,.2,.4],color:'#debf77'}
  ],
  motions:[{id:'extension',node:'Pivot',type:'prismatic',axis:[0,1,0],limits:[0,.6],open:.5,mass:1,stiffness:600,damping:30}]
};

it('discovers and executes a data-composed skill through the existing registry and real articulated jobs',async()=>{
  installHeadlessAssetIO();
  const assets=createAssetModule({gltfLoader:createHeadlessGLTFLoader()});
  const session=createSession(null,{assetModule:assets,environmentFactory:()=>createBlankWorld({id:'evolution-skill-fixture'})});
  await session.world.init();
  const {scene,world}=session;
  let unregister;
  try {
    await scene.addModel({id:'observer',asset:'builtin://agent',position:[0,0,0]});
    await scene.addModel({id:'receiver_station',asset:mast,position:[0,0,2]}).catch(e=>{throw Error(JSON.stringify(e.details));});
    await scene.addModel({id:'another_receiver',asset:mast,position:[3,0,2]});
    for(let i=0;i<20;i++)scene.step();
    const pose=await world.interactions.findInteractionPose('observer','receiver_station',{action:'open',partName:'extension'});
    expect(pose?.status).toBe('approach-pose');
    const approachRoute=await world.navigation.findPath(world.physics.getPosition('observer'),pose.position);
    expect(approachRoute.end.snapped[1]-pose.position[1]).toBeGreaterThan(.18);
    expect(pose.position[1]).toBeCloseTo(0,2);
    const compiled=compileSkillRecipe({schema:'agentscape.skill-recipe',schemaVersion:1,
      id:'calibrate_receiver',version:'1.0.0',description:'Extend the signal measurement mast',
      slots:['instrument'],steps:[
        {slot:'instrument',source:'asset',name:'open',partName:'extension'}
      ]},[{id:'extended',kind:'interaction-verified',targetId:'instrument',capability:'OPEN',source:'physical-articulation',partName:'extension'}]);
    const waitJob=async ({scene,job})=>{
      for(let i=0;i<2700&&scene.getJob(job.id).status==='running';i++){
        scene.step();
        if(i%12===0)await yieldToEventLoop();else await Promise.resolve();
      }
      expect(scene.getJob(job.id).status).not.toBe('running');
    };
    unregister=registerSkillRecipe(world.skills,compiled,{scene,
      resolveActor:()=> 'observer',
      authorize:({actor,target})=>actor==='observer'&&target==='receiver_station',waitJob,requirePhysics:true});
    expect(world.skills.definitions()).toEqual(expect.arrayContaining([expect.objectContaining({name:'calibrate_receiver'})]));
    const response=await world.skills.invoke('calibrate_receiver',{bindings:{instrument:'receiver_station'}},{profile:'builder'});
    expect(response.success,JSON.stringify(response)).toBe(true);
    expect(response.result,JSON.stringify(response.result.value.steps.map(s=>({name:s.name,status:s.status,diagnostics:s.diagnostics,coordinate:s.evidence?.coordinate})))).toMatchObject({status:'succeeded',outcome:{verified:true,physicsVerified:true}});
    expect(world.store.get('observer').state.navigation).toMatchObject({status:'arrived',targetReached:true,projectedReached:false});
    expect(response.result.value.steps.map(s=>[s.name,s.verification,s.outcome.physicsVerified])).toEqual([
      ['open','verified',true]
    ]);
    expect(world.skills.executionPolicy('calibrate_receiver',response.result).outcome.state).toBe('verified');
    expect(response.result.value.checks[0].verified).toBe(true);
    expect(response.result.value.checks[0].evidence.commandId).toBe(response.result.value.steps[0].jobId);
    const stale=compileSkillRecipe({...compiled.recipe,id:'stale_mast_evidence',slots:['instrument','other'],steps:[{slot:'other',source:'asset',name:'open',partName:'extension'}]},compiled.criteria);
    const staleResult=await runSkillRecipe(scene,stale,{actor:'observer',bindings:{instrument:'receiver_station',other:'another_receiver'},authorize:()=>true,waitJob,requirePhysics:true});
    expect(staleResult.value.steps[0]?.outcome?.verified,JSON.stringify(staleResult.value)).toBe(true);
    expect(staleResult.value.reason).toBe('SKILL_RECIPE_STALE_EVIDENCE');
    unregister();unregister=null;
    expect(world.skills.definitions().some(d=>d.name==='calibrate_receiver')).toBe(false);
  } finally {unregister?.();scene.close();world.dispose();}
},60000);
