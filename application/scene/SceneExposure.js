import {z} from 'zod';
import {resolveObjectInteractionPoint} from '../../modules/world/runtime/ObjectTransform.js';

const probe=z.tuple(Array.from({length:3},()=>z.number().min(-100).max(100)));
export const surfaceExposureSchema=z.discriminatedUnion('type',[
  z.object({type:z.literal('authored'),exposed:z.boolean()}).strict(),
  z.object({type:z.literal('vertical-probe'),localPosition:probe}).strict()
]);
export const supportsPhysicalExposure=physics=>Boolean(physics?.world&&physics.backend.hasCapability('scene-query'));

// Callers own exact managed record lifetime. One vertical point sample, not
// a weather volume, wind-driven rain model or whole-object shelter inference.
export function readSurfaceExposureEvidence(record,physics,id,rule){
  if(!record||record.active===false)return null;
  if(rule.type==='authored')return {kind:'authored',exposed:rule.exposed};
  if(!supportsPhysicalExposure(physics))return null;
  const pose=resolveObjectInteractionPoint(record,physics,id,{position:rule.localPosition,forward:[0,1,0]});
  if(!pose)return null;
  const [x,y,z]=pose.position;
  const from=[x,y+.005,z],to=[x,y+20.005,z];
  const hit=physics.raycast(from,to,{excludeId:id});
  return {kind:'vertical-probe',exposed:!hit,from,to,hit:hit??null};
}

export function readSurfaceExposure(record,physics,id,rule){
  return readSurfaceExposureEvidence(record,physics,id,rule)?.exposed??null;
}

// Geometry only. Caller owns the current record and actor grant; a reading is never an action receipt.
export function nearProbeTick(scene,actor,record,physics,id,rule){
  if(rule?.type!=='vertical-probe')return null;
  const report=scene.observeAgents({actorIds:[actor],view:'actor'}).observations?.[0];
  if(report?.actorId!==actor||report.view!=='actor'||report.status!=='observed'||
     !report.observations?.some(o=>o.id===id&&o.visibility==='visible'))return null;
  const sample=resolveObjectInteractionPoint(record,physics,id,{position:rule.localPosition,forward:[0,1,0]});
  const eye=report.eye,point=sample?.position;
  if(!eye||!point||!supportsPhysicalExposure(physics))return null;
  const distance=Math.hypot(...point.map((n,i)=>n-eye[i]));
  if(!Number.isFinite(distance)||distance<.01||distance>1.5)return null;
  const hit=physics.raycast(eye,point,{excludeId:actor});
  if(hit&&hit.id!==id)return null;
  return report.tick;
}
