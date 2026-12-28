import * as THREE from 'three';
import {managedHostWorld} from './ManagedHostBindings.js';
import {createPosture} from '../../modules/world/runtime/animation/SeatPosture.js';
import {createLyingPosture} from './RestPosture.js';
const fail=code=>Object.assign(new Error(code),{code});

/** Host-defined slots attached to actual managed physical surfaces. */
export function mountSceneRestPose(scene,{id,actorId,slot,mode='sit'}){
  const world=managedHostWorld(scene);
  const physical=scene.inspectPhysics({id});
  if(physical.source!=='solver'||physical.bodyType!=='fixed'||physical.colliderCount<1)throw fail('REST_PHYSICS_REQUIRED');
  if(!['sit','lie'].includes(mode)||world.store.get(actorId).manifest?.type!=='agent')throw fail('REST_SCOPE_INVALID');
  const controller=mode==='sit'?createPosture({THREE,world,actorId,benchId:id,seat:slot}):
    createLyingPosture(world,{actorId,targetId:id,slot});
  const [enter,leave]=mode==='sit'?['sit','stand']:['lie','get_up'];
  const entered=mode==='sit'?'seated':'lying';
  const read=controller.read;
  const remove=[];
  let closed=false;
  const dispose=()=>{if(closed)return;closed=true;for(const stop of remove.reverse())stop();controller.dispose();};
  try{
    remove.push(scene.registerEntity({id,attachTo:'runtime',label:id,read}));
    for(const name of [enter,leave])remove.push(scene.registerAction({
      target:id,name,description:name===enter?'Use the authored fixed support after physical approach.': 'Return to the verified standing stance.',
      ...(mode==='sit'?{actorAccess:name===enter?'visible':'self'}:{}),
      available:({actor})=>!closed&&actor===actorId&&read().posture===(name===enter?'standing':entered),
      execute:(_,{signal})=>{
        if(name===enter){
          const p=world.physics.getPosition(actorId);
          if(!p||!world.physics.checkBodyPose(actorId,[p[0],p[1]+.035,p[2]])?.clear)throw fail('REST_APPROACH_BLOCKED');
        }
        return mode==='sit'?controller[name]({signal,approach:name===enter}):controller[name===enter?'lie':'rise']({signal});
      },
      verify:({value,after})=>({verified:name===enter?after.posture===entered&&after.evidence?.supported===true:
        after.posture==='standing'&&value?.posture==='standing',kind:'kinematic-supported-posture',
        physicsVerified:false,loadBearingVerified:false,state:after})
    }));
    remove.push(scene.subscribeSimulationStep(dt=>controller.update(dt)));
    remove.push(world.events.on('world.disposing',dispose));
  }catch(error){dispose();throw error;}
  return Object.freeze({read,approachPosition:controller.approachPosition,enter,leave,dispose});
}
