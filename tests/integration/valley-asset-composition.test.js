import {it,expect} from 'vitest';
import {setImmediate} from 'node:timers/promises';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {mountScenePianoKeys} from '../../application/scene/ScenePiano.js';
import {CUMULUS_ID} from '../../modules/world/content/CloudPresets.js';

const model=(id,asset,position)=>({id,asset:'builtin://'+asset,level:'physical',transform:{position}});
async function settle(scene,job,limit=2500){
 for(let i=0;i<limit;i++){
   const state=scene.getJob(job.id);
   if(state.status!=='running')return await scene.waitJob(job.id);
   scene.step();if(i%12===0)await setImmediate();else await Promise.resolve();
 }
 scene.cancelJob(job.id);
 await setImmediate();
 const terminal=await scene.waitJob(job.id);
 throw Error('Job exceeded fixed step budget: '+JSON.stringify(terminal));
}

it('composes the valley, reusable sky and a mounted instrument in one managed world and reopens it',async()=>{
 const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Valley composition',
  environment:{type:'builtin',id:'valley-common'},presentation:{cloudPreset:CUMULUS_ID},
  objects:[model('valley_actor','agent',[0,0,10]),model('valley_piano','grand_piano',[4,0,-6])]};
 let scene,reopened,piano,fresh;
 try{
  scene=await openScene({project});
  const world=managedHostWorld(scene);piano=mountScenePianoKeys(scene,{id:'valley_piano',actorId:'valley_actor'});
  expect(scene.observe()).toMatchObject({presentation:{cloudPreset:CUMULUS_ID},cloudDisplay:'not-rendered'});
  expect(scene.inspect('valley_piano',{actor:'valley_actor'}).capabilities.find(c=>c.name==='press_key')).toMatchObject({available:false});
  for(let i=0;i<30;i++)scene.step();
  const walk=await settle(scene,scene.interact({actor:'valley_actor',action:'navigate',position:[4,0,-4.3]}));
  expect(walk).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
  expect(world.physics.getPosition('valley_actor')[2]).toBeLessThan(-4);
  const press=await settle(scene,scene.interact({actor:'valley_actor',target:'valley_piano',action:'invoke',source:'project',name:'press_key',args:{midi:60,velocity:.7}}),180);
  expect(press).toMatchObject({status:'succeeded',result:{verification:{status:'verified',evidence:{note:{keyId:'valley_piano:key:60',timbre:'silent',released:true},physicsVerified:false}}}});
  const savedPosition=world.physics.getPosition('valley_actor');
  reopened=await openScenePackage((await scene.save()).value);
  expect(reopened.observe()).toMatchObject({presentation:{cloudPreset:CUMULUS_ID},cloudDisplay:'not-rendered'});
  expect(managedHostWorld(reopened).physics.getPosition('valley_actor')).toEqual(savedPosition);
  fresh=mountScenePianoKeys(reopened,{id:'valley_piano',actorId:'valley_actor'});
  expect(reopened.inspect('valley_piano',{actor:'valley_actor'}).capabilities.find(c=>c.name==='press_key')).toMatchObject({available:true});
  expect(fresh.read().lastPress).toBeNull();
 }finally{fresh?.dispose();reopened?.close();piano?.dispose();scene?.close();}
},30000);
