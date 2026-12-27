import {objectInteractionPoints} from '../../modules/world/spec/ObjectInteractionPoints.js';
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
  document.extend({schemaVersion:z.literal(2),members:members(member.extend({purposes:objectPurposes.optional()}))}),
  document.extend({schemaVersion:z.literal(3),members:members(member.extend({purposes:objectPurposes.optional(),interactionPoints:objectInteractionPoints.optional()}))})
]).refine(value=>new Set(value.members.map(item=>item.id)).size===value.members.length,'Duplicate prefab member ID');
const override=z.object({memberId:id,id:id.optional(),transform:transform.optional()}).strict().refine(value=>value.id!==undefined||value.transform!==undefined,'Override must change ID or transform');
const requestId=z.union([id,z.uuid()]);
export const capturePrefabSchema=z.object({operation:z.literal('capture'),name:z.string().trim().min(1).max(100),ids:z.array(id).min(1).max(MAX_PREFAB_MEMBERS),origin:vec3.optional()}).strict().refine(value=>new Set(value.ids).size===value.ids.length,'Duplicate selection');
export const instantiatePrefabSchema=z.object({operation:z.literal('instantiate'),prefab:prefabSchema,instanceId:id,transform:transform.default(()=>({position:[0,0,0],quaternion:[0,0,0,1],scale:1})),overrides:z.array(override).max(MAX_PREFAB_MEMBERS).default([]),requestId:requestId.optional(),expectedRevision:z.number().int().nonnegative().optional()}).strict();
export const preflightPrefabSchema=instantiatePrefabSchema.omit({requestId:true}).extend({operation:z.literal('preflight')});
export const prefabRequestSchema=z.discriminatedUnion('operation',[capturePrefabSchema,instantiatePrefabSchema,preflightPrefabSchema]);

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
      ...(record.purposes===undefined?{}:{purposes:record.purposes}),
      ...(record.interactionPoints===undefined?{}:{interactionPoints:record.interactionPoints})};
  });
  // Parsing the bounded declaration clones its data; never capture live state or grants.
  const schemaVersion=members.some(item=>item.interactionPoints!==undefined)?3:members.some(item=>item.purposes!==undefined)?2:1;
  return prefabSchema.parse({schema:'agentscape.prefab',schemaVersion,name:args.name,members});
}

// One plan for both author diagnostics and transactional instantiation. When a
// report is requested, collect input/asset failures without spawning anything.
function evaluatePrefab(world,args,resolveAssetId,report=null){
  const root=args.transform;
  const overrides=new Map(),used=new Set(),members=new Set(args.prefab.members.map(item=>item.id));
  const reject=(error,stage,memberId)=>{
    if(!report)throw error;
    report.diagnostics.push({memberId,stage,code:error.code});
  };
  for(const item of args.overrides){
    if(!members.has(item.memberId)||overrides.has(item.memberId)){
      reject(sceneError('PREFAB_OVERRIDE_INVALID'),'override',item.memberId);continue;
    }
    overrides.set(item.memberId,item);
  }
  return args.prefab.members.map(item=>{
    const change=overrides.get(item.id),key=change?.id||args.instanceId+'_'+item.id;
    if(!id.safeParse(key).success)reject(sceneError('PREFAB_INSTANCE_ID_INVALID'),'id',item.id);
    else if(used.has(key)||world.store.has(key)||world.projectCapabilities?.has(key)||world.entities?.has(key))
      reject(sceneError('DUPLICATE_ID'),'id',item.id);
    used.add(key);
    let assetId,admission,assetStatus='present',levelStatus='supported';
    try{
      assetId=resolveAssetId(item.asset,item.level);
      admission=assetAdmission(world.assetModule.getManifest(assetId));
    }catch(error){
      if(!['ASSET_UNAVAILABLE','CAPABILITY_UNAVAILABLE','ASSET_REJECTED'].includes(error.code))throw error;
      reject(error,'asset',item.id);
      if(error.code==='ASSET_UNAVAILABLE'){assetStatus='missing';levelStatus='unchecked';}
      else if(error.code==='ASSET_REJECTED')assetStatus='rejected';
      else levelStatus='unsupported';
    }
    const local=change?.transform||item.transform;
    const parsed=transform.safeParse(composePrefabTransform(root,local));
    if(!parsed.success)reject(sceneError('PREFAB_TRANSFORM_INVALID'),'transform',item.id);
    if(report)report.members.push({memberId:item.id,id:key,asset:item.asset,level:item.level,assetStatus,levelStatus,
      ...(assetId?{assetId,admission}:{}),
      purposes:(item.purposes??[]).map(({need,recipe,version})=>{
        // Only the trusted destination host can answer this. No role check,
        // authorization token, recipe body or runtime callback enters the report.
        const admitted=report.hasPurposeRecipe?.({recipe,version});
        return {need,recipe,version,status:admitted===true?'available':admitted===false?'missing':'unchecked'};
      })});
    return {memberId:item.id,id:key,assetId,asset:item.asset,admission,pose:parsed.data,purposes:item.purposes,interactionPoints:item.interactionPoints};
  });
}

export function planPrefab(world,args,resolveAssetId){
  return evaluatePrefab(world,args,resolveAssetId);
}

export function preflightPrefab(world,args,resolveAssetId,hasPurposeRecipe){
  const report={diagnostics:[],members:[],hasPurposeRecipe};
  evaluatePrefab(world,args,resolveAssetId,report);
  return {schema:'agentscape.prefab-preflight',schemaVersion:1,instanceId:args.instanceId,
    scope:'admission-only',canInstantiate:report.diagnostics.length===0,
    authorization:'unchecked',sceneConditions:'unchecked',
    members:report.members,diagnostics:report.diagnostics};
}
