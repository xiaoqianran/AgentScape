import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {compileInteractionContract} from '../../../../modules/world/runtime/interaction/InteractionContract.js';
import {residentArticulationHints} from '../../../../modules/world/runtime/interaction/ResidentArticulationAccess.js';
import {rigidBodyActions} from '../../../../modules/world/runtime/interaction/ManipulationActions.js';

// Static, already-seen descriptions only. Do not call scene.inspect, provider
// readers or live availability predicates, or infer permission.
export function describePerceivedPurpose(scene,item,includeUnlabelled=false){
  const world=managedHostWorld(scene),record=world.store.has(item.id)?world.store.get(item.id):null;
  if(!record||record.active===false||(!includeUnlabelled&&!record.purposes?.length))return null;
  const manifest=record.manifest;
  const caps=compileInteractionContract(manifest).contracts.map(c=>({source:'asset',name:c.action,partName:c.target.partName}));
  if(manifest.actions?.includes('pickup')||manifest.physics?.body==='dynamic')caps.push({source:'asset',name:'pickup'},{source:'asset',name:'drop'});
  if(manifest.surfaces?.length)caps.push({source:'asset',name:'place'});
  if(manifest.physics?.colliders?.length)for(const name of rigidBodyActions)caps.push({source:'asset',name});
  for(const [partName,part] of Object.entries(manifest.parts??{})){
    if(part.joint?.type==='prismatic')caps.push({source:'asset',name:'slide',partName});
    if(part.joint?.type==='revolute')caps.push({source:'asset',name:'rotateJoint',partName});
  }
  for(const hint of item.actionHints??[])if(hint.source==='native-physics')caps.push({source:hint.source,name:hint.name,...(hint.partName?{partName:hint.partName}:{})});
  // Internal identity and grant-bindable hints; rank exposes neither record
  // handles nor asset identities to the resident/model.
  return {purposes:record.purposes??[],capabilities:caps,incarnation:record,
    roleHints:includeUnlabelled||record.purposes?.some(p=>p.slot)?residentArticulationHints(record):[]};
}

// Host-only incarnation check, after caller's object grant. It returns no state
// and does not invoke owner/provider visibility callbacks.
export function currentPurposeIncarnation(scene,id,record){
  const world=managedHostWorld(scene);
  return world.store.has(id)&&world.store.get(id)===record&&record.active!==false;
}

// Model policies receive only own outcomes and explicit proximal observations,
// not the owner's solver diagnostics.
export function residentPolicyHistory(history){
  return history.map(event=>!event.use||event.use.verified?event:{...event,use:{
    verified:false,reason:event.use.reason==='OBJECT_PURPOSE_OBSERVED_WET'
      ?event.use.reason:'OBJECT_PURPOSE_ATTEMPT_BLOCKED'
  }});
}

export function residentPolicyMemory(memory){
  if(!memory?.useEpisodes)return memory;
  return {...memory,useEpisodes:{...memory.useEpisodes,events:residentPolicyHistory(memory.useEpisodes.events)}};
}
