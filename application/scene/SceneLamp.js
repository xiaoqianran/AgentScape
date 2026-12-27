import * as THREE from 'three';
import {managedHostWorld} from './ManagedHostBindings.js';
import {registerHostResidentDevice} from '../../modules/world/runtime/ProjectCapabilities.js';

const fail=code=>Object.assign(new Error(code),{code});
const POWER=4, GLOW=1;

/** Trusted native local composition. Never exposes a private display or arbitrary script. */
export function mountSceneLampSwitch(scene,{id,actorId,label='Desk lamp'}={}){
  const world=managedHostWorld(scene);
  if(typeof actorId!=='string'||!actorId||typeof id!=='string'||!id)throw fail('LAMP_BINDING_REQUIRED');
  const record=world.store.has(id)?world.store.get(id):null;
  const shade=record?.object?.getObjectByName('DeskLampShade');
  if(record?.assetId!=='desk_lamp'||record.manifest?.source?.kind!=='builtin'||record.active===false||
    !shade?.isMesh||!shade.material?.isMeshStandardMaterial||!world.physics.getPosition(id))throw fail('LAMP_ASSET_REQUIRED');
  const object=record.object,original=shade.material;
  const material=original.clone(),light=new THREE.PointLight(0xffcf92,0,2,2);
  light.name='DeskLampLight';light.position.set(0,.39,0);light.visible=false;
  let closed=false,removeEntity,removeAction,stopStore,stopDisposing;
  const read=()=>({on:light.visible&&light.intensity===POWER&&material.emissiveIntensity===GLOW,
    lightIntensity:light.intensity,emissiveIntensity:material.emissiveIntensity});
  const available=({actor,object:target})=>{
    if(closed||actor!==actorId||target!==object||!world.store.has(id)||world.store.get(id)!==record||
      !world.store.has(actor)||world.store.get(actor).manifest?.type!=='agent'||world.store.get(actor).active===false||
      record.state?.heldBy||world.interactions.heldByAgent(actor))return false;
    const a=world.physics.getPosition(actor),b=world.physics.getPosition(id);
    return Boolean(a&&b&&Math.hypot(a[0]-b[0],a[2]-b[2])<=1.5&&Math.abs(a[1]-b[1])<=1.3);
  };
  const set=on=>{
    light.visible=on;light.intensity=on?POWER:0;
    material.emissiveIntensity=on?GLOW:0;
    return {on};
  };
  try{
    material.emissive.setHex(0xffcf92);material.emissiveIntensity=0;
    shade.material=material;object.add(light);
    removeEntity=scene.registerEntity({id,label,attachTo:'runtime',read});
    removeAction=registerHostResidentDevice(world.projectCapabilities,'lamp-power',{
      target:id,name:'set_power',description:'Turn the desk lamp light on or off.',available,
      execute:({on})=>set(on),
      verify:({args,after})=>({kind:'device-state',verified:after.on===args.on&&
        light.parent===object&&shade.material===material&&light.visible===args.on&&
        after.lightIntensity===(args.on?POWER:0)&&after.emissiveIntensity===(args.on?GLOW:0),physicsVerified:false})
    },{actorId});
    stopStore=world.store.observe((key,next)=>{if(key===id&&next!==record)dispose();});
    stopDisposing=world.events.on('world.disposing',dispose);
  }catch(error){dispose();throw error;}
  function dispose(){
    if(closed)return;closed=true;
    stopDisposing?.();stopStore?.();removeAction?.();removeEntity?.();
    light.removeFromParent();light.dispose();
    if(shade.material===material)shade.material=original;
    material.dispose();
  }
  return Object.freeze({read,dispose});
}
