import * as z from 'zod/v4';
import { assetAdmission } from '../../../asset/model/admission.js';
import { compileInteractionContract } from './InteractionContract.js';
import { RESIDENT_CARRY } from './ResidentCarryAccess.js';
import { RESIDENT_DEVICE } from './ResidentDeviceAccess.js';

// One reviewed policy family. No arbitrary runtime/project code is callable.
export const RESIDENT_ARTICULATION = 'asset-articulation';
export const residentCapabilityGrants = z.array(z.enum([RESIDENT_ARTICULATION,RESIDENT_DEVICE,RESIDENT_CARRY])).max(3)
  .refine(values=>new Set(values).size===values.length,'Duplicate role capability');
const target = z.string().min(1).max(256);
const partName = z.string().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/);
const name = z.string().min(1).max(256);
export const residentArticulationIntent = z.strictObject({
  action:z.literal('invoke'), target, name, partName, args:z.strictObject({}).default({})
});
export const residentArticulationHint = z.strictObject({
  source:z.literal('asset'), name, partName, assetId:target, roleCapability:z.literal(RESIDENT_ARTICULATION)
});

/** Structural public hint only. Never call a project reader/availability callback. */
export function residentArticulationHints(record) {
  const manifest=record?.manifest;
  if(!manifest || record.active===false || typeof record.assetId!=='string')return [];
  if(!Object.keys(manifest.parts||{}).length)return [];
  try {
    if(assetAdmission(manifest).status!=='ready')return [];
    return compileInteractionContract(manifest).contracts.flatMap(contract=>{
      const joint=manifest.parts[contract.target.partName]?.joint;
      const coordinate=contract.verifierTarget.target;
      if(!['revolute','prismatic'].includes(joint?.type)||!Array.isArray(joint.limits)||joint.limits.length!==2||
        !joint.limits.every(Number.isFinite)||joint.limits[0]>=joint.limits[1]||
        coordinate<joint.limits[0]||coordinate>joint.limits[1])return [];
      const hint=residentArticulationHint.safeParse({source:'asset',name:contract.action,
        partName:contract.target.partName,assetId:record.assetId,roleCapability:RESIDENT_ARTICULATION});
      return hint.success?[hint.data]:[];
    });
  }catch{return [];} // Invalid/unverified authored manifests never gain actor authority.
}
