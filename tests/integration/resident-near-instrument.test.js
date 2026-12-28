import {it,expect} from 'vitest';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {openScene} from '../../application/scene/SceneFacade.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {mountScenePlanters,observeScenePlanterWater} from '../../application/scene/ScenePlanters.js';
import {residentAffordances} from '../../apps/life/domain/residents/ResidentAffordances.mjs';
import {valve} from '../../examples/planter-ecology/proof.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';

const actor='gardener',ids=['east','west'],version='1.0.0',name='request_watering';
const recipe={schema:'agentscape.skill-recipe',schemaVersion:1,id:name,version,description:'Raise the soil bed request flag.',
  slots:['bed'],steps:[{slot:'bed',source:'asset',name:'open',partName:'tap'}]};
const criteria=[{id:'raised',kind:'interaction-verified',targetId:'bed',capability:'OPEN',source:'physical-articulation',partName:'tap'}];
const key=id=>'use:'+id+':'+name+'@'+version;
const state={energy:90,enjoyment:20,history:[]};
const pose=position=>({position,quaternion:[0,0,0,1],scale:1});
const wall={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Opaque shield',type:'opaque_shield',body:'fixed',
  components:[{id:'Body',shape:'box',size:[4,3,.12],position:[0,1.5,0],color:'#73838c',collision:true}],motions:[]};
const wait=async({scene,job})=>{
  for(let i=0;i<2400&&scene.getJob(job.id).status==='running';i++){scene.step();if(i%12===0)await yieldTurn();}
};

for(const dry of ids)it('selects the actually dry bed before lifting its flag: '+dry,async()=>{
  installHeadlessAssetIO();
  const scene=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Paired planter flags',
    environment:{type:'builtin',id:'monument-hall'},objects:[]}});
  let mount;
  try{
    const allowed=new Set(ids),world=managedHostWorld(scene);
    const addBed=id=>scene.addModel({id,asset:valve,position:[id==='east'?.65:-.65,0,4],
      purposes:[{need:'curiosity',recipe:name,version}],
      interactionPoints:[{id:'reader',position:[0,0,1.1],forward:[0,0,-1]}]});
    for(const id of ids)expect((await addBed(id)).status).toBe('succeeded');
    await scene.addModel({id:actor,asset:'builtin://agent',position:[0,0,5.1]});for(let i=0;i<30;i++)scene.step();
    const config={beds:ids.map(id=>({id,areaM2:1,capacityL:1,initialWaterL:id===dry?0:.6,exposure:{type:'vertical-probe',localPosition:[0,1.4,.3]}})),
      model:{rainMmPerHour:0,evaporationMmPerHour:0,transpirationMmPerHour:0}};
    const service=residentAffordances({recipes:[{recipe,criteria}],needLevel:()=>90,
      authorize:r=>r.actor===actor&&allowed.has(r.target),availability:ids.map(target=>({target,recipe:name,version,kind:'planter-water',maxWaterL:0}))});
    const tick=world.simulation.tick;
    const offers=()=>service.rank(scene,actor,state,0).map(o=>[o.action,o.knowledge]);
    expect(offers()).toHaveLength(2);
    expect(await service.actOnObservation(scene,actor,state,0,wait)).toBeNull();
    mount=mountScenePlanters(scene,config);
    const wet=ids.find(id=>id!==dry);
    expect(offers().map(o=>o[1])).toEqual([{status:'unknown'},{status:'unknown'}]);
    expect(observeScenePlanterWater(scene,actor,dry)).toEqual({waterL:0,tick});
    expect(service.observeCondition(scene,actor,key(wet))).toEqual({status:'observed',value:'above-limit',tick});
    allowed.delete(dry);
    expect(service.observeCondition(scene,actor,key(dry))).toEqual({status:'unknown'});
    expect(await service.actOnObservation(scene,actor,state,0,wait)).toBeNull();
    allowed.add(dry);
    await scene.addModel({id:'screen',asset:wall,position:[0,0,4.65]});
    scene.step();
    expect(observeScenePlanterWater(scene,actor,dry)).toBeNull();
    expect(await service.actOnObservation(scene,actor,state,0,wait)).toBeNull();
    await scene.remove({id:'screen'});scene.step();
    const result=await service.actOnObservation(scene,actor,state,0,wait);
    expect(result?.action).toBe(key(dry));expect(result?.use.verified).toBe(true);
    expect(result.use.jobs).toHaveLength(1);
    const done=scene.getJob(result.use.jobs[0]);expect(done.status).toBe('succeeded');
    expect(done.result.outcome.physicsVerified).toBe(true);
    expect(world.physics.getArticulationState(dry,'tap').coordinate).toBeGreaterThan(.4);
    expect(world.physics.getArticulationState(wet,'tap').coordinate).toBeLessThan(.05);
    await scene.setTransform({id:actor,transform:pose([0,0,5.1])});
    const before=world.simulation.tick;
    await scene.remove({id:dry});await addBed(dry);
    expect(world.simulation.tick).toBe(before);
    expect(observeScenePlanterWater(scene,actor,dry)).toBeNull();
    expect(service.observeCondition(scene,actor,key(dry))).toEqual({status:'unknown'});
    expect(await service.actOnObservation(scene,actor,state,0,wait)).toBeNull();
    // A genuine job finished, but the role or actor changed before its result
    // was consumed. The earlier sensor observation cannot confer a use/grant.
    mount.dispose();
    mount=mountScenePlanters(scene,{...config,beds:config.beds.map(b=>({...b,initialWaterL:b.id===wet?0:.6}))});
    let completed=null;
    const denied=await service.actOnObservation(scene,actor,state,0,async ctx=>{
      await wait(ctx);completed=scene.getJob(ctx.job.id);const at=world.simulation.tick;
      if(dry==='east')allowed.delete(wet);
      else {await scene.remove({id:actor});await scene.addModel({id:actor,asset:'builtin://agent',position:[0,0,5.1]});}
      expect(world.simulation.tick).toBe(at);
    });
    expect(completed?.result.outcome.physicsVerified).toBe(true);
    expect(denied?.use.verified).toBe(false);
  }finally{mount?.dispose();scene.close();}
},60000);
