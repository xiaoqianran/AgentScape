import { assetIdFromRef } from '../../asset/model/AssetRef.js';
import { inferCarryCapability, isCarryOperation } from '../runtime/interaction/CarryCapability.js';
import { compileBehaviorGraph } from '../runtime/behavior/BehaviorCompiler.js';
import { compileInteractionContract } from '../runtime/interaction/InteractionContract.js';
import { compileRuleGraph } from '../runtime/behavior/RuleGraph.js';

export const WORLD_BEHAVIOR_BUNDLE_SCHEMA='agentscape.world-behavior-bundle';
export const WORLD_BEHAVIOR_BUNDLE_VERSION=1;

export function compileWorldBehaviorBundle(worldIR){
  const entityIds=new Set((worldIR?.entities||[]).map((entity)=>entity.id).filter(Boolean));
  const behaviorGraph=compileBehaviorGraph(worldIR?.interactions||[],{worldRevisionId:worldIR?.revision?.id || null});
  for(const command of behaviorGraph.commands){
    for(const [field,id] of [['targetId',command.targetId],['supportId',command.supportId]]){
      if(id&&!entityIds.has(id)){
        const error=new Error(`Behavior ${field} is outside World IR entities: ${id}`);
        error.code='WORLD_BEHAVIOR_REFERENCE_INVALID'; error.commandId=command.commandId; error.entityId=id; throw error;
      }
    }
  }
  const capabilityIntents=(worldIR?.entities||[])
    .filter((entity)=>entity.id && entity.capabilityIntent?.length)
    .map((entity)=>({entityId:entity.id,capabilities:[...entity.capabilityIntent]}));
  const ruleGraph=compileRuleGraph(worldIR?.rules||[]);
  for(const rule of ruleGraph.rules){
    const refs=[rule.condition?.targetId,rule.effect?.targetId].filter(Boolean);
    for(const id of refs){
      if(!entityIds.has(id)){
        const error=new Error(`Rule target is outside World IR entities: ${id}`);
        error.code='WORLD_RULE_REFERENCE_INVALID'; error.ruleId=rule.id; error.entityId=id; throw error;
      }
    }
  }
  return {schema:WORLD_BEHAVIOR_BUNDLE_SCHEMA,schemaVersion:WORLD_BEHAVIOR_BUNDLE_VERSION,worldRevisionId:worldIR?.revision?.id || null,capabilityIntents,behaviorGraph,ruleGraph};
}

export function admitWorldBehavior(bundle,{resolvedAssets=[],getManifest}={}){
  if(bundle?.schema!==WORLD_BEHAVIOR_BUNDLE_SCHEMA||bundle.schemaVersion!==WORLD_BEHAVIOR_BUNDLE_VERSION) throw new TypeError('Unsupported WorldBehavior bundle');
  const byId=new Map((resolvedAssets||[]).filter((item)=>item.id).map((item)=>[item.id,item]));
  const issues=[];
  for(const intent of bundle.capabilityIntents||[]){
    const target=byId.get(intent.entityId);
    if(!target){issues.push({code:'BEHAVIOR_INTENT_TARGET_MISSING',targetId:intent.entityId});continue;}
    const assetId=assetIdFromRef(target.assetRef);
    if(!assetId){issues.push({code:'BEHAVIOR_INTENT_TARGET_UNRESOLVED',targetId:intent.entityId});continue;}
    const manifest=getManifest?.(assetId);
    const actions=new Set((manifest?.actions||[]).map((action)=>String(action).toUpperCase()));
    if (inferCarryCapability(manifest).eligible) for (const name of ['PICKUP','DROP','PLACE']) actions.add(name);
    else if (manifest?.physics?.carryable === false) for (const name of ['PICKUP','DROP','PLACE']) actions.delete(name);
    for(const capability of intent.capabilities){
      if(!actions.has(capability)) issues.push({code:'BEHAVIOR_CAPABILITY_INTENT_UNSUPPORTED',targetId:intent.entityId,capability,assetId});
    }
  }
  for(const command of bundle.behaviorGraph.commands){
    const targetId=command.targetId;
    const target=targetId?byId.get(targetId):null;
    if(targetId&&!target){issues.push({code:'BEHAVIOR_TARGET_MISSING',commandId:command.commandId,targetId});continue;}
    const assetId=assetIdFromRef(target?.assetRef);
    if(targetId&&!assetId){issues.push({code:'BEHAVIOR_TARGET_UNRESOLVED',commandId:command.commandId,targetId});continue;}
    if(command.invocation){
      const {name,source,partName,args}=command.invocation;
      const issue=code=>issues.push({code,commandId:command.commandId,targetId,capability:command.capability,assetId});
      // The declarative pipeline resolves asset manifests, not arbitrary live
      // Code Projects or external providers. They remain valid draft content.
      if(source!=='asset'){issue('BEHAVIOR_PROVIDER_UNAVAILABLE');continue;}
      let matches=[];
      try{
        matches=compileInteractionContract(getManifest?.(assetId)).contracts
          .filter(contract=>contract.action===name&&(!partName||contract.target.partName===partName));
      }catch{/* rejected below */}
      if(!matches.length)issue('BEHAVIOR_CAPABILITY_UNSUPPORTED');
      else if(matches.length!==1)issue('BEHAVIOR_PART_REQUIRED');
      else if(Object.keys(args).length)issue('BEHAVIOR_ARGUMENTS_UNSUPPORTED');
      // Manifest match is admission only, never live execution or verification.
    }else if(['OPEN','CLOSE','PICKUP'].includes(command.capability)){
      const manifest=getManifest?.(assetId);
      const action=command.capability.toLowerCase();
      const supported = (manifest?.actions?.includes(action) || (isCarryOperation(action) && inferCarryCapability(manifest).eligible))
        && (!isCarryOperation(action) || manifest?.physics?.carryable !== false);
      if(!supported) issues.push({code:'BEHAVIOR_CAPABILITY_UNSUPPORTED',commandId:command.commandId,targetId,capability:command.capability,assetId});
    }
  }
  return {status:issues.length?'rejected':'ready',issues};
}
