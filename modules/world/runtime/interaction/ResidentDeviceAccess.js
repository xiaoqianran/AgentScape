import * as z from 'zod/v4';

export const RESIDENT_DEVICE='trusted-device';

// Reviewed host-controlled provider families, separate from authored metadata.
// Each name and schema belongs to the provider, never to a resident or asset.
const policies=Object.freeze({
  'piano-key':Object.freeze({name:'press_key',assetId:'grand_piano',evidenceKind:'entity-key-travel',
    description:'Stand at the piano keys and press one diagnostic MIDI key. Verifies key travel and release, not sound or applied force.',
    input:z.strictObject({midi:z.int().min(21).max(108),velocity:z.number().finite().min(0).max(1)})}),
  'lamp-power':Object.freeze({name:'set_power',assetId:'desk_lamp',evidenceKind:'device-state',
    description:'Stand within reach of this lamp and turn its light on or off.',
    input:z.strictObject({on:z.boolean()})})
});
export const residentDevicePolicy=id=>Object.hasOwn(policies,id)?policies[id]:null;
export function isDeviceEvidenceKind(kind) { return Object.values(policies).some(p=>p.evidenceKind===kind); }
const boundedId=z.string().min(1).max(256);
export const residentDeviceIntent=z.strictObject({
  action:z.literal('invoke'),target:boundedId,name:boundedId,
  args:z.record(z.string().min(1).max(64),z.union([z.boolean(),z.number().finite()])).refine(args=>Object.keys(args).length<=4)
});
export const residentDeviceHint=z.strictObject({
  source:z.literal('project'),roleCapability:z.literal(RESIDENT_DEVICE),
  name:boundedId,policyId:z.enum(Object.keys(policies)),bindingId:z.uuid(),available:z.boolean()
});
export function deviceParameters(policy) {
  const schema=z.toJSONSchema(policy.input,{io:'input'});
  delete schema.$schema;
  return schema;
}
export function publicResidentDeviceHint(hint) {
  const policy=residentDevicePolicy(hint.policyId);
  return {source:'project',roleCapability:RESIDENT_DEVICE,name:policy.name,
    available:hint.available,description:policy.description,parameters:deviceParameters(policy)};
}
export function verifiedResidentDeviceResult(policy,result) {
  return result?.verified===true&&result.physicsVerified===false&&
    result.evidenceKind==='project-defined'&&result.evidence?.kind===policy.evidenceKind&&
    result.evidence.physicsVerified===false&&result.evidence.verified===true;
}
