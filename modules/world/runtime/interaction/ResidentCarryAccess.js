import {assetAdmission} from '../../../asset/model/admission.js';

export const RESIDENT_CARRY='asset-carry';
// Names can be reused. This ephemeral handle pins observations to actual world records.
const incarnations=new WeakMap();
let serial=0;
export function carryBinding(record){
  if(!incarnations.has(record))incarnations.set(record,++serial);
  return incarnations.get(record);
}
export function residentCarryHints(world,actor,id,record){
  const m=record?.manifest;
  if(!m||record.active===false||!m.physics||m.type==='agent'||m.capabilityLevel==='visual'||assetAdmission(m).status!=='ready')return [];
  const body=world.physics?.manipulationBody?.(id);
  if(!body?.registered||!body.colliderCount)return [];
  const hint=(name,extra={})=>({name,source:'asset',roleCapability:RESIDENT_CARRY,binding:carryBinding(record),...extra});
  if(body.body==='fixed'&&m.physics.body==='fixed'&&m.surfaces?.length)
    return [hint('place',{surfaceIds:m.surfaces.map(s=>s.id)})];
  if(body.body==='dynamic'&&m.physics.body==='dynamic'&&!record.state?.heldBy){
    try{world.interactions.assertAgentCarryable(actor,id);return [hint('pickup')];}catch{/* No hidden holder or diagnostic exposure. */}
  }
  return [];
}
