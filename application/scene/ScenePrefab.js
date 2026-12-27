import {objectPurposes} from '../../modules/world/spec/ObjectPurposes.js';
import { scenePose } from '../../modules/world/runtime/ObjectTransform.js';
import {composePrefabTransform} from './PrefabTransform.js';
import * as z from 'zod/v4';
import {assetManifests} from '../../modules/asset/registry/manifests/index.js';
import {assetAdmission} from '../../modules/asset/model/admission.js';
import {sceneObjectIdSchema as id,sceneTransformSchema as transform,sceneVector3Schema as vec3} from './SceneProject.js';
import {ref,level,sceneError} from './SceneContracts.js';

export const MAX_PREFAB_MEMBERS=32;
const member=z.object({id,asset:ref,level,transform}).strict();
const members=shape=>z.array(shape).min(1).max(MAX_PREFAB_MEMBERS);
const document=z.strictObject({schema:z.literal('agentscape.prefab'),name:z.string().trim().min(1).max(100)});
export const prefabSchema=z.discriminatedUnion('schemaVersion',[
  document.extend({schemaVersion:z.literal(1),members:members(member)}),
  document.extend({schemaVersion:z.literal(2),members:members(member.extend({purposes:objectPurposes.optional()}))})
]).refine(value=>new Set(value.members.map(item=>item.id)).size===value.members.length,'Duplicate prefab member ID');
const override=z.object({memberId:id,id:id.optional(),transform:transform.optional()}).strict().refine(value=>value.id!==undefined||value.transform!==undefined,'Override must change ID or transform');
const requestId=z.union([id,z.uuid()]);
export const capturePrefabSchema=z.object({operation:z.literal('capture'),name:z.string().trim().min(1).max(100),ids:z.array(id).min(1).max(MAX_PREFAB_MEMBERS),origin:vec3.optional()}).strict().refine(value=>new Set(value.ids).size===value.ids.length,'Duplicate selection');
export const instantiatePrefabSchema=z.object({operation:z.literal('instantiate'),prefab:prefabSchema,instanceId:id,transform:transform.default(()=>({position:[0,0,0],quaternion:[0,0,0,1],scale:1})),overrides:z.array(override).max(MAX_PREFAB_MEMBERS).default([]),requestId:requestId.optional(),expectedRevision:z.number().int().nonnegative().optional()}).strict();
export const prefabRequestSchema=z.discriminatedUnion('operation',[capturePrefabSchema,instantiatePrefabSchema]);

function assetReference(record){
  if(Object.hasOwn(assetManifests,record.assetId))return 'builtin://'+record.assetId;
  const match=/^(?:asset_|pa_)([a-f0-9]{64})$/.exec(record.assetId);
  if(match)return 'asset://sha256/'+match[1];
  throw sceneError('PREFAB_ASSET_NOT_PORTABLE');
}

function currentTransform(record){
  if(record.transform) return transform.parse(scenePose(record));
  const object=record.object;
  if(!object||Math.abs(object.scale.x-object.scale.y)>1e-6||Math.abs(object.scale.x-object.scale.z)>1e-6)throw sceneError('PREFAB_NON_UNIFORM_SCALE');
  return transform.parse({position:object.position.toArray(),quaternion:object.quaternion.toArray(),scale:object.scale.x});
}

export function capturePrefab(world,input,resolveAssetId){
  const args=capturePrefabSchema.parse(input);
  const records=args.ids.map(key=>{
    if(!world.store.has(key))throw sceneError('PREFAB_MEMBER_NOT_FOUND');
    const record=world.store.get(key);
    if(record.active===false||record.state?.heldBy||world.interactions?.isHeld?.(key)||world.interactions?.heldByAgent?.(key)||world.locomotion?.isBusy?.(key))throw sceneError('PREFAB_MEMBER_BUSY_OR_INACTIVE');
    world.agents?.assertAvailable(key);
    return record;
  });
  const pivot=args.origin||currentTransform(records[0]).position;
  const members=records.map((record,index)=>{
    const asset=assetReference(record),capability=record.manifest.capabilityLevel||(record.manifest.physics?'physical':'visual');
    // Do not silently alias a different asset in the same source registry.
    if(resolveAssetId(asset,capability)!==record.assetId)throw sceneError('PREFAB_ASSET_REFERENCE_AMBIGUOUS');
    const pose=currentTransform(record);
    pose.position=pose.position.map((value,i)=>value-pivot[i]);
    return {id:args.ids[index],asset,level:capability,transform:pose,
      ...(record.purposes===undefined?{}:{purposes:record.purposes})};
  });
  // Parsing the bounded declaration clones its data; never capture live state or grants.
  const schemaVersion=members.some(item=>item.purposes!==undefined)?2:1;
  return prefabSchema.parse({schema:'agentscape.prefab',schemaVersion,name:args.name,members});
}

// One instance is a group of independent managed entities, not a second scene graph.
export function planPrefab(world,args,resolveAssetId){
  const root=args.transform;
  const overrides=new Map(),used=new Set(),members=new Set(args.prefab.members.map(item=>item.id));
  for(const item of args.overrides){
    if(!members.has(item.memberId)||overrides.has(item.memberId))throw sceneError('PREFAB_OVERRIDE_INVALID');
    overrides.set(item.memberId,item);
  }
  return args.prefab.members.map(item=>{
    const change=overrides.get(item.id),key=change?.id||args.instanceId+'_'+item.id;
    if(!id.safeParse(key).success)throw sceneError('PREFAB_INSTANCE_ID_INVALID');
    if(used.has(key)||world.store.has(key)||world.projectCapabilities?.has(key)||world.entities?.has(key))throw sceneError('DUPLICATE_ID');
    used.add(key);
    const assetId=resolveAssetId(item.asset,item.level),admission=assetAdmission(world.assetModule.getManifest(assetId));
    const local=change?.transform||item.transform;
    const pose=transform.parse(composePrefabTransform(root,local));
    return {memberId:item.id,id:key,assetId,asset:item.asset,admission,pose,purposes:item.purposes};
  });
}
