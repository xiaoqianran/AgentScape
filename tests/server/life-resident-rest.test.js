import {it,expect} from 'vitest';
import {Group} from 'three';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {openScene} from '../../application/scene/SceneFacade.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {mountSceneRestPose} from '../../application/scene/SceneRestPoses.js';
import {residentRestFixtures,ensureResidentRestFixtures,prepareResidentRestRig,performResidentRest} from '../../apps/life/domain/residents/ResidentRest.mjs';
import {createDistrictProject,residentIds} from '../../apps/life/district.js';
import {advance,initial} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
const pump=scene=>async({job})=>{
  let result;
  scene.waitJob(job.id).then(r=>result=r);
  for(let i=0;!result&&i<2400;i++){scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();}
  if(!result)throw Error('Job did not complete');
  return result;
};
for(const mode of ['sit','lie'])it('uses real '+mode+' support with existing solver and rejects obstructed stance and exit',async()=>{
  const spec=residentRestFixtures().find(d=>d.mode===mode);
  spec.position=[0,0,2];
  const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Rest poses',
    environment:{type:'builtin',id:'monument-hall'},objects:[{id:'resident',asset:'builtin://agent',level:'physical',
      transform:{position:mode==='sit'?[0,0,1.4]:[spec.slot.width/2+spec.slot.standingOffset,0,2]}}]};
  const scene=await openScene({project});
  const world=managedHostWorld(scene),waitJob=pump(scene);
  const invoke=name=>waitJob({job:scene.interact({actor:'resident',target:spec.id,action:'invoke',source:'project',name,args:{}})});
  const block=()=>{
    const object=new Group(),position=scene.inspectPhysics({id:'resident'}).position;
    object.position.set(position[0],1.3,position[2]);object.updateMatrixWorld(true);
    world.physics.addObject('exit-blocker',{physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.26,.15,.26]}]}},object);
  };
  let mount;
  try{
    const [definition]=await ensureResidentRestFixtures(scene,[spec]);
    await prepareResidentRestRig(scene,'resident');
    for(let i=0;i<30;i++)scene.step();
    mount=mountSceneRestPose(scene,{actorId:'resident',...definition});
    expect(scene.inspect(spec.id,{actor:'resident'}).capabilities.map(c=>c.name)).toContain(mount.enter);
    const first=await invoke(mount.enter);
    expect(first,JSON.stringify(first.result)).toMatchObject({status:'succeeded', result:{verification:{status:'verified'}}});
    expect(mount.read()).toMatchObject({posture:mode==='sit'?'seated':'lying',evidence:{supported:true,physicsContact:false,loadBearingVerified:false}});
    if(mode==='lie'){
      const proof=mount.read().evidence;
      expect(proof.points.filter(p=>['hips','abdomen','neck','head'].includes(p.bone))).toHaveLength(4);
      expect(proof.points.every(p=>p.supportId===spec.id&&p.gap>=.025&&p.gap<=.24)).toBe(true);
    }
    block();
    const blockedExit=await invoke(mount.leave);
    expect(blockedExit.status).toBe('failed');
    const failed=advance({...initial(),energy:20},60,{action:'rest',source:'rule'},blockedExit.status==='succeeded');
    expect(failed.energy).toBe(20);
    expect(failed.history.at(-1)).toMatchObject({status:'blocked',action:'rest'});
    expect(failed.history.at(-1).rest).toBeUndefined();
    expect(mount.read()).toMatchObject({posture:mode==='sit'?'seated':'lying',evidence:{supported:true}});
    world.physics.removeObject('exit-blocker');
    const stand=await invoke(mount.leave);
    expect(stand).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
    expect(mount.read()).toMatchObject({posture:'standing',evidence:null});
    block();
    expect((await invoke(mount.enter)).status).toBe('failed');
    expect(mount.read()).toMatchObject({posture:'standing',evidence:null});
    world.physics.removeObject('exit-blocker');
    const lease=world.locomotion.reserveMovement('resident',Symbol('test-free'));
    expect(lease).toBeTypeOf('function');lease();
    mount.dispose();mount=null;
    expect(world.agents.blockingLease('resident')).toBeNull();
    const result=await performResidentRest(scene,{actorId:'resident',...definition,waitJob});
    expect(result,JSON.stringify(result)).toMatchObject({verified:true,evidence:{supported:true}});
    mount=mountSceneRestPose(scene,{actorId:'resident',...definition});
    expect((await invoke(mount.enter)).status).toBe('succeeded');
    world.physics.removeObject(spec.id);
    scene.step();
    expect(mount.read()).toMatchObject({posture:'standing',evidence:null});
  }finally{mount?.dispose();scene.close();}
},30000);

it('runs only explicitly authored rest fixtures in the actual Life district',async()=>{
  const scene=await openScene({project:createDistrictProject()});
  try{
    expect(await ensureResidentRestFixtures(scene)).toEqual([]);
    const definitions=await ensureResidentRestFixtures(scene,residentRestFixtures());
    for(const definition of definitions){
      const result=await performResidentRest(scene,{actorId:residentIds[0],...definition,waitJob:pump(scene)});

      expect(result,JSON.stringify(result)).toMatchObject({verified:true,evidence:{supported:true,physicsContact:false}});
    }
  }finally{scene.close();}
},30000);

it('cannot reuse a retired host binding or approve a different recipe with the same colliders',async()=>{
  const scene=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Rest identity',
    environment:{type:'builtin',id:'monument-hall'},objects:[]}});
  const spec=residentRestFixtures()[0];spec.position=[0,0,2];
  try{
    const [bound]=await ensureResidentRestFixtures(scene,[spec]);
    await scene.remove({id:spec.id});
    expect(await ensureResidentRestFixtures(scene,[spec],{create:false})).toEqual([]);
    await scene.addModel({id:spec.id,asset:spec.recipe,position:spec.position});
    expect(await performResidentRest(scene,{actorId:'resident',...bound,waitJob:pump(scene)}))
      .toMatchObject({verified:false,reason:'REST_SCOPE_INVALID'});
    await scene.remove({id:spec.id});
    const replacement=structuredClone(spec.recipe);replacement.parts[0].material={color:'#ff0000'};
    expect((await scene.addModel({id:spec.id,asset:replacement,position:spec.position})).status).toBe('succeeded');
    await expect(ensureResidentRestFixtures(scene,[spec],{create:false})).rejects.toMatchObject({code:'REST_FIXTURE_IDENTITY_MISMATCH'});
  }finally{scene.close();}
},30000);