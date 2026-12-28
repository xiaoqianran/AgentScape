import {it,expect} from 'vitest';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {buildCodeProject} from '../../dev/build-code-project.mjs';
import {openCodeProject} from '../../application/native-scene/CodeProject.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';

async function run(scene, request){
 const job=scene.interact(request);
 for(let i=0;i<3600&&scene.getJob(job.id).status==='running';i++){
  scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();
 }
 return scene.waitJob(job.id);
}
it('discovers independent lamp and physical gate, verifies a real joint and restores the world',async()=>{
 installHeadlessAssetIO();
 const project=await buildCodeProject({entry:'examples/light-water-workshop/world.js',id:'world_f3c26dca702b449db483a8e270fabd20',name:'Light & Water'});
 const host=await openCodeProject({project,authorized:true,autoStart:false});let reopened;
 try{
  expect(host.scene.inspect('workshop_lamp').capabilities.some(x=>x.name==='set_light')).toBe(true);
  const bad=await run(host.scene,{action:'custom',target:'workshop_lamp',name:'set_light',args:{on:'yes'}});
  expect(bad.status).toBe('failed');expect(host.scene.inspect('workshop_lamp').state.on).toBe(true);
  const lamp=await run(host.scene,{action:'custom',target:'workshop_lamp',name:'set_light',args:{on:false}});
  expect(lamp).toMatchObject({status:'succeeded',result:{verification:{status:'verified'},value:{physicsVerified:false}}});
  const outOfReach=host.scene.inspect('irrigation_gate',{actor:'workshop_keeper'}).capabilities.find(x=>x.name==='open');
  expect(outOfReach).toMatchObject({available:false,reason:'OUT_OF_REACH',canApproach:true});
  const result=await run(host.scene,{action:'invoke',actor:'workshop_keeper',target:'irrigation_gate',source:'asset',name:'open',partName:'tap',args:{}});

  expect(result).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
  const joint=host.world.physics.getArticulationState('irrigation_gate','tap');
  expect(joint.coordinate).toBeGreaterThan(.4);
  const saved=(await host.scene.save()).value;
  reopened=await openCodeProject({project:saved,authorized:true,autoStart:false});
  expect(reopened.scene.inspect('workshop_lamp').state.on).toBe(false);
  expect(reopened.world.physics.getArticulationState('irrigation_gate','tap').coordinate).toBeGreaterThan(.4);
  const close=await run(reopened.scene,{action:'invoke',actor:'workshop_keeper',target:'irrigation_gate',source:'asset',name:'close',partName:'tap',args:{}});
  expect(close.status).toBe('succeeded');
  const blocker={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Service stop',type:'service_stop',body:'fixed',components:[{id:'Block',shape:'box',position:[0,1.25,0],size:[.8,.2,.8],color:'#cf9770',collision:true}],motions:[]};
  await reopened.scene.addModel({id:'service_stop',asset:blocker,position:[-2.2,0,.3]});
  const blocked=await run(reopened.scene,{action:'invoke',actor:'workshop_keeper',target:'irrigation_gate',source:'asset',name:'open',partName:'tap',args:{}});
  expect(blocked.result.value.reason).toBe('STALL');
  expect(blocked.result.value.attribution.blockerCandidates.some(x=>x.objectId==='service_stop')).toBe(true);
  expect(blocked.status).toBe('failed');
  expect(blocked.result.verification.status).not.toBe('verified');
  console.log('WORKSHOP_PROOF',JSON.stringify({physicalGate:joint.coordinate,lampOn:false,reopened:true,blocked:blocked.status}));
 }finally{reopened?.close();host.close()}
},90000);
