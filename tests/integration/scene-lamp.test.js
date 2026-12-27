import {expect,it} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {mountSceneLampSwitch} from '../../application/scene/SceneLamp.js';

it('releases lamp presentation resources and does not restore old resident authority with a saved object ID',async()=>{
  const scene=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Device lifecycle',
    environment:{type:'builtin',id:'monument-hall'},objects:[
      {id:'lamp',asset:'builtin://desk_lamp',level:'physical',transform:{position:[1.1,0,.65]}},
      {id:'worker',asset:'builtin://agent',level:'physical',transform:{position:[0,0,1.5]}}
    ]}});
  let mounted,reopened,fresh;
  const step=async current=>{for(let i=0;i<30;i++){current.step();await Promise.resolve();}};
  const invoke={action:'invoke',source:'project',target:'lamp',actor:'worker',name:'set_power',args:{on:true}};
  try{
    await step(scene);
    const world=managedHostWorld(scene),object=world.store.get('lamp').object,shade=object.getObjectByName('DeskLampShade');
    const original=shade.material;
    mounted=mountSceneLampSwitch(scene,{id:'lamp',actorId:'worker'});
    const binding=world.projectCapabilities.residentDeviceHints('lamp','worker')[0].bindingId;
    const hints=world.projectCapabilities.actorActionHints('lamp','worker');
    expect(hints.filter(h=>h.name==='set_power')).toEqual([expect.objectContaining({bindingId:binding})]);
    expect(world.projectCapabilities.actorActionHints('lamp','other').some(h=>h.name==='set_power')).toBe(false);
    const activeMaterial=shade.material;
    expect(activeMaterial).not.toBe(original);
    expect(()=>mountSceneLampSwitch(scene,{id:'lamp',actorId:'worker'})).toThrow('PROJECT_ENTITY_CONFLICT');
    expect(shade.material).toBe(activeMaterial);
    const activeLight=object.getObjectByName('DeskLampLight');
    const job=scene.interactActor(invoke,{capabilities:['trusted-device'],expectedDeviceBinding:binding});
    expect(await scene.waitJob(job.id)).toMatchObject({status:'succeeded',result:{outcome:{verified:true,physicsVerified:false}}});
    expect(activeLight.visible).toBe(true);
    const saved=(await scene.save()).value;
    mounted.dispose();
    expect(activeLight.parent).toBeNull();expect(shade.material).toBe(original);
    expect(world.projectCapabilities.residentDeviceHints('lamp','worker')).toEqual([]);
    scene.close();

    reopened=await openScenePackage(saved);
    await step(reopened);
    const nextWorld=managedHostWorld(reopened);
    expect(nextWorld.projectCapabilities.residentDeviceHints('lamp','worker')).toEqual([]);
    expect(()=>reopened.interactActor(invoke,{capabilities:['trusted-device'],expectedDeviceBinding:binding})).toThrow('ROLE_TARGET_UNAVAILABLE');
    fresh=mountSceneLampSwitch(reopened,{id:'lamp',actorId:'worker'});
    expect(fresh.read()).toEqual({on:false,lightIntensity:0,emissiveIntensity:0});
    expect(()=>reopened.interactActor(invoke,{capabilities:['trusted-device'],expectedDeviceBinding:binding})).toThrow('ROLE_TARGET_UNAVAILABLE');
    const newBinding=nextWorld.projectCapabilities.residentDeviceHints('lamp','worker')[0].bindingId;
    expect(newBinding).not.toBe(binding);
    const newJob=reopened.interactActor(invoke,{capabilities:['trusted-device'],expectedDeviceBinding:newBinding});
    expect(await reopened.waitJob(newJob.id)).toMatchObject({status:'succeeded',result:{outcome:{verified:true,physicsVerified:false}}});
    const nextObject=nextWorld.store.get('lamp').object;
    reopened.close();reopened=null;
    expect(nextObject.getObjectByName('DeskLampLight')).toBeUndefined();
  }finally{fresh?.dispose();mounted?.dispose();scene.close();reopened?.close();}
},30000);
