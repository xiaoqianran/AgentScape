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
export function readSurfaceExposure(record,physics,id,rule){
  if(!record||record.active===false)return null;
  if(rule.type==='authored')return rule.exposed;
  if(!supportsPhysicalExposure(physics))return null;
  const pose=resolveObjectInteractionPoint(record,physics,id,{position:rule.localPosition,forward:[0,1,0]});
  if(!pose)return null;
  const [x,y,z]=pose.position;
  return !physics.raycast([x,y+.005,z],[x,y+20.005,z],{excludeId:id});
}