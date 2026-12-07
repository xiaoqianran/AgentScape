import {inferCarryCapability} from './interaction/CarryCapability.js';
import {nativeSupportContacts} from './interaction/NativePhysicalTarget.js';
import {npcPositionSchema} from './NpcMission.js';

const recordFor=(world,id)=>world.store.has(id)?world.store.get(id):null;
const eligible=record=>record&&record.active!==false&&inferCarryCapability(record.manifest,{
  scale:record.physicsScale??record.object?.scale?.x??1,allowProvisional:record.state?.authoringPromotion?.usage==='movable'
}).eligible;
export const validCarryGoal=(world,goal)=>{
  if(goal.kind==='visit')return !goal.carrying||eligible(recordFor(world,goal.carrying));
  const object=recordFor(world,goal.kind==='place'?goal.objectId:goal.targetId);
  if(!eligible(object))return false;
  if(goal.kind==='pickup'){
    if(!goal.fromSupport)return true;
    const source=recordFor(world,goal.fromSupport.targetId);
    return Boolean(source&&source.active!==false&&source.manifest.surfaces?.some(s=>s.id===goal.fromSupport.surfaceId));
  }
  const support=recordFor(world,goal.targetId);
  return Boolean(support&&support.active!==false&&support.manifest.surfaces?.some(s=>!goal.surfaceId||s.id===goal.surfaceId));
};

export const sameCarryIdentity=(world,id,record)=>Boolean(record&&recordFor(world,id)===record&&record.active!==false);
export function heldIdentity(world,actorId,id,record){
  const held=record?.state?.heldBy;
  return sameCarryIdentity(world,id,record)&&held?.kind==='agent'&&held.id===actorId&&world.interactions?.heldByAgent(actorId)===id;
}
export function carryEvidence(world,actorId,id,record){
  if(!heldIdentity(world,actorId,id,record)||world.physics.manipulationBody(id)?.body!=='kinematic')return null;
  const position=world.physics.getPosition(id);
  const anchor=world.physics.anchorPose(actorId,world.interactions.holdAnchor(actorId));
  if(!npcPositionSchema.safeParse(position).success||!npcPositionSchema.safeParse(anchor?.position).success)return null;
  const anchorError=Math.hypot(...position.map((n,i)=>n-anchor.position[i]));
  if(anchorError>.12)return null;
  return {objectId:id,position:[...position],anchorError,attachment:'kinematic-anchor',graspVerified:false};
}
/** Live source proof must be acquired immediately before the pickup transfer.
 * The object must actually be released, dynamically supported and settled. */
export function sourceSupportEvidence(world,objectId,source){
  const object=recordFor(world,objectId),support=recordFor(world,source.targetId);
  if(!sameCarryIdentity(world,objectId,object)||!sameCarryIdentity(world,source.targetId,support)||
    object.state?.heldBy||world.interactions.isHeld(objectId))return null;
  const body=world.physics.manipulationBody(objectId),position=world.physics.getPosition(objectId);
  if(body?.body!=='dynamic'||!npcPositionSchema.safeParse(position).success||
    !support.manifest.surfaces?.some(s=>s.id===source.surfaceId))return null;
  const geometry=world.spatial.supportGeometry(objectId,source.targetId,{surfaceId:source.surfaceId});
  const motion=world.physics.getMotion(objectId);
  if(!geometry.supported||!nativeSupportContacts(world.physics,objectId,source.targetId).length||
    !motion||(!motion.sleeping&&!(motion.linearSpeed<=.04&&motion.angularSpeed<=.12)))return null;
  return {targetId:source.targetId,surfaceId:source.surfaceId,contactVerified:true,position:[...position]};
}
export function verifyCarryOperation(world,actorId,effect,result){
  if(!sameCarryIdentity(world,effect.targetId,effect.record)||!sameCarryIdentity(world,effect.objectId,effect.object))return null;
  if(result?.actorId!==actorId||result?.targetId!==effect.targetId)return null;
  if(effect.kind==='pickup'){
    if(result.status!=='held')return null;
    const carry=carryEvidence(world,actorId,effect.objectId,effect.object);
    const source=result.sourceSupport;
    if(effect.fromSupport&&(!sameCarryIdentity(world,effect.fromSupport.targetId,effect.sourceRecord)||
      source?.targetId!==effect.fromSupport.targetId||source?.surfaceId!==effect.fromSupport.surfaceId||
      source.contactVerified!==true||!npcPositionSchema.safeParse(source.position).success))return null;
    return carry?{kind:'pickup',targetId:effect.targetId,carry,...(effect.fromSupport?{sourceSupport:source}:{})}:null;
  }
  if(result.status!=='placed'||result.heldId!==effect.objectId||result.settled!==true||result.supportVerified!==true)return null;
  const surfaceId=effect.surfaceId??result.support?.surfaceId;
  if(!surfaceId||result.support?.surfaceId!==surfaceId)return null;
  const source=sourceSupportEvidence(world,effect.objectId,{targetId:effect.targetId,surfaceId});
  return source?{kind:'place',targetId:effect.targetId,objectId:effect.objectId,surfaceId,position:source.position,settled:true,contactVerified:true}:null;
}
