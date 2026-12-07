import {compileInteractionContract} from './interaction/InteractionContract.js';
import {jointAtTarget} from './NpcMission.js';

/** Resolve semantics from the asset manifest, never from a built-in object name. */
export function resolveMissionActuation(world,goal){
  if(!world.store.has(goal.targetId))return null;
  const record=world.store.get(goal.targetId);
  if(record.active===false)return null;
  const matches=compileInteractionContract(record.manifest).contracts.filter(c=>
    c.action===goal.action&&(goal.partName==null||c.target.partName===goal.partName));
  if(matches.length!==1)return null;
  const contract=matches[0],partName=contract.target.partName;
  const jointType=record.manifest.parts[partName].joint?.type;
  if(!['prismatic','revolute'].includes(jointType))return null;
  return {record,targetId:goal.targetId,partName,action:goal.action,jointType,target:contract.verifierTarget.target};
}

/** A settled interaction receipt is necessary but insufficient: re-read the
 * actual joint while the same object identity and reservation are held. */
export function verifyMissionActuation(world,effect,result){
  if(!world.store.has(effect.targetId)||world.store.get(effect.targetId)!==effect.record||effect.record.active===false)return null;
  if(result?.status!=='action-completed'||result.targetReached!==true||result.settled!==true||
    result.id!==effect.targetId||result.partName!==effect.partName||result.action!==effect.action||
    !Number.isFinite(result.target)||Math.abs(result.target-effect.target)>1e-8)return null;
  const live=world.physics?.getArticulationState?.(effect.targetId,effect.partName,{target:effect.target});
  if(live?.jointType!==effect.jointType||!jointAtTarget({...effect,coordinate:live.coordinate}))return null;
  if(live.limits?.length===2&&(live.coordinate<live.limits[0]-(effect.jointType==='prismatic'?.03:.08)||
    live.coordinate>live.limits[1]+(effect.jointType==='prismatic'?.03:.08)))return null;
  return {kind:'actuate',targetId:effect.targetId,partName:effect.partName,action:effect.action,jointType:effect.jointType,
    coordinate:live.coordinate,target:effect.target,settled:true};
}
