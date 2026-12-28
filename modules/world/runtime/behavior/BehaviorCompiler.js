export const BEHAVIOR_COMMAND_SCHEMA='agentscape.runtime-command';
export const BEHAVIOR_COMMAND_VERSION=1;

const clean=v=>typeof v==='string'?v.trim():'';
const LEGACY_CAPABILITIES=new Set(['OPEN','CLOSE','PICKUP','PLACE','SWITCH']);
const invocationKeys=['name','source','partName','args'];

// Data only. Unknown registered names and providers are valid declarations;
// only live admission and the Scene can decide whether they are executable.
export function normalizeInteractionInvocation(intent){
  const capability=clean(intent.capability).toUpperCase();
  if(LEGACY_CAPABILITIES.has(capability)&&!invocationKeys.some(key=>Object.hasOwn(intent,key)))return null;
  const name=Object.hasOwn(intent,'name')?clean(intent.name):clean(intent.capability).toLowerCase();
  if(!name||name.length>256||name.toUpperCase()!==capability)throw new TypeError('Registered interaction name must match capability');
  const source=clean(intent.source),partName=clean(intent.partName);
  if(Object.hasOwn(intent,'source')&&(!source||source.length>256))throw new TypeError('Invalid interaction source');
  if(Object.hasOwn(intent,'partName')&&(!partName||partName.length>100))throw new TypeError('Invalid interaction partName');
  const args=intent.args===undefined?{}:intent.args;
  const plain=value=>value!==null&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype;
  if(!plain(args))throw new TypeError('Interaction args must be a JSON object');
  let count=0;
  const visit=(value,depth=0)=>{
    if(++count>2048||depth>16)throw new TypeError('Interaction arguments exceed data budget');
    if(value===null||typeof value==='boolean'||typeof value==='string' || Number.isFinite(value))return;
    if(Array.isArray(value)){for(const child of value)visit(child,depth+1);return;}
    if(plain(value)){for(const [key,child] of Object.entries(value)){
      if(['__proto__','prototype','constructor'].includes(key))throw new TypeError('Invalid interaction argument key');
      visit(child,depth+1);
    }return;}
    throw new TypeError('Interaction arguments must be finite JSON data');
  };
  visit(args);
  if(new TextEncoder().encode(JSON.stringify(args)).length>16384)throw new TypeError('Interaction arguments exceed data budget');
  return {name,...(source?{source}:{}),...(partName?{partName}:{}),args:structuredClone(args)};
}

export function compileInteractionIntent(intent,{worldRevisionId=null}={}){
  if(!intent||typeof intent!=='object'||Array.isArray(intent)) throw new TypeError('Interaction intent must be an object');
  const id=clean(intent.id); const targetId=clean(intent.targetId); const supportId=clean(intent.supportId); const capability=clean(intent.capability).toUpperCase();
  if(!id||!capability) throw new TypeError('Interaction intent requires id and capability');
  const invocation=normalizeInteractionInvocation(intent);
  if((invocation||capability!=='PLACE')&&!targetId)throw new TypeError(`${capability} interaction intent requires targetId`);
  const actorId=clean(intent.actorId)||null;
  const command={
    schema:BEHAVIOR_COMMAND_SCHEMA,schemaVersion:BEHAVIOR_COMMAND_VERSION,
    commandId:`interaction:${id}`,kind:'interaction',capability,...(actorId?{actorId}:{}),
    preconditions:[],effects:[],verifierTarget:{type:'interaction-contract',capability,settledRequired:true},
    source:{interactionId:id,...(worldRevisionId?{worldRevisionId}:{})}
  };
  if(invocation){
    command.targetId=targetId;
    command.invocation=invocation;
    command.preconditions=[{kind:'target-supports-capability',targetId,capability,...invocation}];
    command.effect={kind:'invoke-registered-capability',targetId,...invocation};
    command.verifierTarget={type:'registered-scene-job',targetId,...invocation};
  } else if(capability==='OPEN'||capability==='CLOSE'){
    command.targetId=targetId;
    command.preconditions=[{kind:'target-supports-capability',targetId,capability}];
    command.effect={kind:'execute-interaction-contract',capability,targetId};
    command.verifierTarget.targetId=targetId;
  } else if(capability==='PICKUP'){
    command.targetId=targetId;
    command.preconditions=[{kind:'target-carryable',targetId}];
    command.effect={kind:'execute-pickup',targetId};
    command.verifierTarget={type:'pickup',targetId,heldRequired:true};
  } else if(capability==='PLACE'){
    const supportId=clean(intent.supportId);
    if(!supportId) throw new TypeError('PLACE interaction intent requires supportId');
    command.supportId=supportId; command.targetId=supportId;
    command.preconditions=[{kind:'actor-holds-object'},{kind:'support-target',supportId}];
    command.effect={kind:'execute-place',supportId};
    command.verifierTarget={type:'place',supportId,supportVerifiedRequired:true,settledRequired:true};
  } else if(capability==='SWITCH'){
    const stateKey=clean(intent.stateKey); if(!stateKey) throw new TypeError('SWITCH interaction intent requires stateKey');
    if(!Object.prototype.hasOwnProperty.call(intent,'value')) throw new TypeError('SWITCH interaction intent requires value');
    if(typeof intent.value!=='string' && typeof intent.value!=='boolean' && intent.value!==null&&!Number.isFinite(intent.value)) throw new TypeError('SWITCH value must be finite JSON scalar');
    command.targetId=targetId;
    command.stateKey=stateKey; command.value=intent.value;
    command.preconditions=[{kind:'state-target',targetId,stateKey}];
    command.effect={kind:'set-state',targetId,stateKey,value:intent.value};
    command.verifierTarget={type:'state-transition',targetId,stateKey,value:intent.value};
  }
  return command;
}

// Recompile untrusted serialized requests; never copy their effects or verifier.
export function recompileBehaviorCommand(input){
  if(input?.schema===BEHAVIOR_COMMAND_SCHEMA||input?.source?.interactionId){
    if(input.schema!==BEHAVIOR_COMMAND_SCHEMA||input.schemaVersion!==BEHAVIOR_COMMAND_VERSION||input.kind!=='interaction')
      throw new TypeError('Unsupported RuntimeCommand');
    const intent={id:input.source?.interactionId,actorId:input.actorId,targetId:input.targetId,
      supportId:input.supportId,capability:input.capability,stateKey:input.stateKey,value:input.value};
    if(input.invocation){
      for(const key of invocationKeys)if(Object.hasOwn(input.invocation,key))intent[key]=input.invocation[key];
    }
    return compileInteractionIntent(intent,{worldRevisionId:input.source?.worldRevisionId});
  }
  return compileInteractionIntent(input?.intent || input);
}

export function compileBehaviorGraph(interactions=[],opts={}){
  if(!Array.isArray(interactions)) throw new TypeError('Interactions must be an array');
  const commands=interactions.map(item=>compileInteractionIntent(item,opts));
  const ids=new Set();
  for(const command of commands){if(ids.has(command.commandId)) throw new TypeError(`Duplicate runtime command: ${command.commandId}`); ids.add(command.commandId);}
  return {schema:BEHAVIOR_COMMAND_SCHEMA,schemaVersion:BEHAVIOR_COMMAND_VERSION,commands};
}

export function verifyBehaviorCommand(command,result){
  const verifier=command?.verifierTarget;
  if(!verifier) return {verified:false,reason:'VERIFIER_TARGET_MISSING'};
  if(verifier.type==='interaction-contract'){
    const verified=result?.status==='action-completed'&&result?.targetReached===true&&result?.settled===true&&result?.targetId===verifier.targetId&&result?.action?.toUpperCase()===verifier.capability;
    return verified?{verified:true}:{verified:false,reason:'POST_CONDITION_NOT_VERIFIED'};
  }
  if(verifier.type==='pickup') return result?.status==='held' && result?.targetId===verifier.targetId ? {verified:true}:{verified:false,reason:'PICKUP_NOT_VERIFIED'};
  if(verifier.type==='place') return result?.status==='placed' && result?.supportVerified===true && result?.settled===true && result?.targetId===verifier.supportId ? {verified:true}:{verified:false,reason:'PLACE_NOT_VERIFIED'};
  if(verifier.type==='state-transition') return result?.status==='state-transition-applied' && result?.targetId===verifier.targetId && result?.stateKey===verifier.stateKey && Object.is(result?.value,verifier.value) ? {verified:true}:{verified:false,reason:'STATE_TRANSITION_NOT_VERIFIED'};
  // The generic result is verified by the live Scene Job, not by inspecting
  // a detached result object for caller-supplied success flags.
  if(verifier.type==='registered-scene-job')return {verified:false,reason:'SCENE_JOB_VERIFICATION_REQUIRED'};
  return {verified:false,reason:'VERIFIER_TYPE_UNSUPPORTED'};
}

export function executeBehaviorCommand(runtime,command,{invokeRegistered}={}){
  if(command?.schema!==BEHAVIOR_COMMAND_SCHEMA || command.schemaVersion!==BEHAVIOR_COMMAND_VERSION){ const error=new TypeError('Unsupported RuntimeCommand'); error.code='RUNTIME_COMMAND_UNSUPPORTED'; throw error; }
  if(command.kind!=='interaction') { const error=new TypeError(`Unsupported RuntimeCommand kind: ${command.kind}`); error.code='RUNTIME_COMMAND_KIND_UNSUPPORTED'; throw error; }
  if(command.invocation){
    if(command.source?.worldRevisionId && runtime.currentWorldRevision?.revision?.id!==command.source.worldRevisionId)
      throw Object.assign(new Error('Behavior command belongs to another world revision'),{code:'WORLD_REVISION_CHANGED'});
    if(typeof invokeRegistered!=='function')
      throw Object.assign(new Error('Registered action requires the host Scene executor'),{code:'BEHAVIOR_EXECUTOR_UNAVAILABLE'});
    return invokeRegistered({action:'invoke',target:command.targetId,actor:command.actorId,...command.invocation});
  }
  if(command.capability==='OPEN'||command.capability==='CLOSE') return runtime.commands?.approachAndInteract ? runtime.commands.approachAndInteract(command.actorId,command.targetId,command.capability.toLowerCase()) : runtime.interactions.approachAndInteract(command.actorId,command.targetId,command.capability.toLowerCase());
  if(command.capability==='PICKUP') return runtime.commands?.approachAndPickup ? runtime.commands.approachAndPickup(command.actorId,command.targetId) : runtime.interactions.approachAndPickup(command.actorId,command.targetId);
  if(command.capability==='PLACE') return runtime.commands?.approachAndPlace ? runtime.commands.approachAndPlace(command.actorId,command.supportId) : runtime.interactions.approachAndPlace(command.actorId,command.supportId);
  if(command.capability==='SWITCH') return runtime.commands?.applyStateTransition ? runtime.commands.applyStateTransition(command.targetId,command.stateKey,command.value,{source:'behavior-command',commandId:command.commandId}) : runtime.applyStateTransition(command.targetId,command.stateKey,command.value,{source:'behavior-command',commandId:command.commandId});
  const error=new TypeError(`Unsupported RuntimeCommand capability: ${command.capability}`); error.code='RUNTIME_COMMAND_CAPABILITY_UNSUPPORTED'; throw error;
}
