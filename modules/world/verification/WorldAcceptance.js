import { compileVisualLayout, evaluateVisualLayout } from './VisualLayoutAcceptance.js';
import { compileAcceptanceFindings } from './Finding.js';
import { getInteractionEvidence } from './InteractionEvidence.js';
import { SemanticWorldView } from '../runtime/semantic/SemanticWorldView.js';
import { nativePhysicalTarget } from '../runtime/interaction/NativePhysicalTarget.js';

const SCHEMA='agentscape.world-acceptance';
const VERSION=1;
const scalar=v=>v===null||typeof v==='string'||typeof v==='number'||typeof v==='boolean';
const clean=v=>typeof v==='string'?v.trim():'';

export function compileWorldAcceptance(criteria=[]){
  if(!Array.isArray(criteria)) throw new TypeError('Acceptance criteria must be an array');
  const ids=new Set();
  const checks=criteria.map((item,index)=>{
    if(!item||typeof item!=='object'||Array.isArray(item)) throw new TypeError(`Acceptance[${index}] must be an object`);
    const id=clean(item.id),kind=clean(item.kind);
    if(!id||ids.has(id)) throw new TypeError(`Acceptance[${index}] requires unique id`); ids.add(id);
    if(!kind) throw new TypeError(`Acceptance[${index}] requires kind`);
    if(!['world-valid','visual-layout','object-exists','state-equals','interaction-verified','relation-exists','no-unresolved'].includes(kind)) throw new TypeError(`Acceptance[${index}] unsupported kind: ${kind}`);
    const check={id,kind};
    if(kind==='visual-layout') Object.assign(check,compileVisualLayout(item));
    else if(item.expectedOverlaps!==undefined||item.expectedFloating!==undefined) throw new TypeError('Visual layout declarations require kind visual-layout');
    if(['object-exists','state-equals','interaction-verified'].includes(kind)) check.targetId=clean(item.targetId);
    if(kind==='state-equals'){ check.stateKey=clean(item.stateKey); check.value=item.value; if(!check.targetId||!check.stateKey||!Object.prototype.hasOwnProperty.call(item,'value')||!scalar(item.value)) throw new TypeError(`Acceptance[${index}] state-equals requires targetId/stateKey/scalar value`); }
    if(['state-equals','interaction-verified'].includes(kind) && item.source != null) {
      check.source=clean(item.source);
      if(!check.source) throw new TypeError(`Acceptance[${index}] source must be non-empty`);
    }
    if(kind==='interaction-verified'){ if(clean(item.partName))check.partName=clean(item.partName); check.capability=clean(item.capability).toUpperCase(); if(!check.targetId||!check.capability) throw new TypeError(`Acceptance[${index}] interaction-verified requires targetId/capability`); }
    if(kind==='relation-exists'){
      check.subject=clean(item.subject); check.predicate=clean(item.predicate).toUpperCase(); check.object=clean(item.object);
      if(item.objectAnyOf!=null) {
        if(check.object || !Array.isArray(item.objectAnyOf) || !item.objectAnyOf.length || item.objectAnyOf.length>32 || item.objectAnyOf.some(value=>!clean(value))) throw new TypeError('Use object or a bounded objectAnyOf');
        check.objectAnyOf=[...new Set(item.objectAnyOf.map(clean))];delete check.object;
      }
      if(clean(item.surfaceId)) check.surfaceId=clean(item.surfaceId);
      if(!check.subject||!check.predicate||(!check.object&&!check.objectAnyOf)) throw new TypeError(`Acceptance[${index}] relation-exists requires subject/predicate/object`);
      if(!['ON','NEAR','INSIDE','CONTAINS','SUPPORTS'].includes(check.predicate)) throw new TypeError(`Acceptance[${index}] unsupported relation predicate: ${check.predicate}`);
    }
    if(kind==='object-exists'&&!check.targetId) throw new TypeError(`Acceptance[${index}] object-exists requires targetId`);
    if(clean(item.description)) check.description=clean(item.description);
    return check;
  });
  return {schema:SCHEMA,schemaVersion:VERSION,checks};
}

export function evaluateWorldAcceptance(runtime,graph,{unresolvedMutations=undefined,worldRevisionId=null,validationEvidence=null}={}){
  if(graph?.schema!==SCHEMA||graph.schemaVersion!==VERSION) throw new TypeError('Unsupported WorldAcceptance graph');
  // An empty plan is a valid draft, not an independently verified outcome.
  if(graph.checks.length===0) return {
    schema:SCHEMA,schemaVersion:VERSION,status:'world-incomplete',verifiedCount:0,failedCount:1,
    checks:[{id:'acceptance-criteria',kind:'evidence',verified:false,reason:'ACCEPTANCE_CRITERIA_EMPTY'}]
  };
  const facts=runtime?.semantic || new SemanticWorldView(runtime);
  let validation=validationEvidence, validationRead=validationEvidence!=null;
  const readValidation=()=>{if(!validationRead){validationRead=true;validation=runtime?.validator?.run?.();}return validation;};
  const evidence=graph.checks.map(check=>{
    if(check.kind==='visual-layout')return evaluateVisualLayout(runtime,check,readValidation());
    if(check.kind==='world-valid'){
      const validation=readValidation();
      if(validation?.physics?.status==='not-verified')return {id:check.id,kind:check.kind,verified:false,reason:'PHYSICAL_LAYOUT_NOT_VERIFIED',evidence:structuredClone(validation)};
      return validation?.ok===true ? {id:check.id,kind:check.kind,verified:true,evidence:{validation:structuredClone(validation)}} : {id:check.id,kind:check.kind,verified:false,reason:'WORLD_VALIDATION_FAILED',evidence:validation?structuredClone(validation):null};
    }
    if(check.kind==='object-exists'){
      const entity=facts.entity(check.targetId);
      return {id:check.id,kind:check.kind,verified:entity.exists,targetId:check.targetId,source:entity.source,
        ...(!entity.exists?{reason:entity.reason}:{})};
    }
    if(check.kind==='state-equals'){
      const fact=facts.state(check.targetId,check.stateKey,check.source ? {source:check.source} : {});
      const base={id:check.id,kind:check.kind,targetId:check.targetId,stateKey:check.stateKey,expected:check.value,source:fact.source};
      if(fact.status!=='known')return {...base,verified:false,truth:'unknown',reason:fact.reason};
      const verified=Object.is(fact.value,check.value);
      return {...base,verified,truth:verified?'true':'false',actual:fact.value,...(!verified?{reason:'STATE_MISMATCH'}:{})};
    }
    if(check.kind==='interaction-verified'){
      const projectAction=runtime?.projectCapabilities?.hasAction?.(check.targetId,check.capability.toLowerCase());
      const native=nativePhysicalTarget(runtime?.entities,runtime?.physics,check.targetId);
      const nativeAction=Boolean(native&&(
        (native.metadata.manipulable&&['PUSH','DRAG','ROTATE'].includes(check.capability))||
        (native.metadata.carryable&&['PICKUP','DROP','CARRY'].includes(check.capability))||
        (native.metadata.surfaces?.length&&check.capability==='PLACE')||
        Object.entries(native.manifest?.parts||{}).some(([name,part])=>(!check.partName||check.partName===name)&&
          (part.joint.type==='prismatic'?check.capability==='SLIDE':check.capability==='ROTATEJOINT'))));
      const nativeReceiptTarget=nativeAction||(check.capability==='PLACE'&&runtime?.store?.has?.(check.targetId));
      const physicalAction=projectAction && (nativeAction||runtime?.affordances?.inspect?.(check.targetId)?.actions?.some(action =>
        action.action?.toUpperCase() === check.capability && ['interaction','world-action'].includes(action.execution)));
      if(!check.source && projectAction && physicalAction) {
        return {id:check.id,kind:check.kind,verified:false,targetId:check.targetId,
          expected:check.capability,...(check.partName?{partName:check.partName}:{}),reason:'INTERACTION_SOURCE_REQUIRED'};
      }
      const evidenceSource=check.source==='asset'?'physical-articulation'
        :check.source==='project'?'project-defined':check.source || null;
      let evidence=evidenceSource==='native-physics'&&!nativeReceiptTarget?null:
        getInteractionEvidence(runtime,check.targetId,check.capability,
          {worldRevisionId,...(evidenceSource?{source:evidenceSource}:{}),...(check.partName?{partName:check.partName}:{})});
      if(evidence?.source==='native-physics'&&!nativeReceiptTarget)evidence=null;
      if(evidence?.source==='native-physics'&&evidence.result?.heldId&&!runtime?.store?.has?.(evidence.result.heldId)&&!nativePhysicalTarget(runtime?.entities,runtime?.physics,evidence.result.heldId))evidence=null;
      const verified=Boolean(evidence);
      return {id:check.id,kind:check.kind,verified,targetId:check.targetId,expected:check.capability,
        ...(check.partName?{partName:check.partName}:{}),...(check.source?{source:check.source}:{}),...(evidence?{evidence}:{reason:'INTERACTION_NOT_VERIFIED'})};
    }
    if(check.kind==='relation-exists'){
      const fact=facts.relation(check);
      return {id:check.id,kind:check.kind,verified:fact.truth==='true',subject:check.subject,predicate:check.predicate,
        ...(check.objectAnyOf?{objectAnyOf:check.objectAnyOf}:{object:check.object}),...(check.surfaceId?{surfaceId:check.surfaceId}:{}),
        truth:fact.truth,source:fact.source,...(fact.evidenceKind?{evidenceKind:fact.evidenceKind}:{}),
        ...(fact.evidence?{evidence:fact.evidence}:{reason:fact.reason})};
    }
    if (!Array.isArray(unresolvedMutations)) return {id:check.id,kind:check.kind,verified:false,reason:'EVIDENCE_MISSING'};
    const verified=unresolvedMutations.length===0;
    return {id:check.id,kind:check.kind,verified,...(!verified?{reason:'UNRESOLVED_MUTATIONS',unresolvedCount:unresolvedMutations.length}:{})};
  });
  const failed=evidence.filter(x=>!x.verified);
  return {schema:SCHEMA,schemaVersion:VERSION,status:failed.length?'world-incomplete':'world-accepted',checks:evidence,verifiedCount:evidence.length-failed.length,failedCount:failed.length};
}

export {SCHEMA as WORLD_ACCEPTANCE_SCHEMA,VERSION as WORLD_ACCEPTANCE_VERSION};


export function buildAcceptanceEvidenceBundle(graph,result,{worldRevisionId=null,source='runtime',provenance=null}={}){
  if(graph?.schema!==SCHEMA||graph.schemaVersion!==VERSION) throw new TypeError('Unsupported WorldAcceptance graph');
  if(!result||typeof result!=='object') throw new TypeError('WorldAcceptance result is required');
  return {
    schema:'agentscape.acceptance-evidence',schemaVersion:1,required:true,
    source,
    ...(worldRevisionId?{worldRevisionId}:{}),
    ...(provenance?{provenance:structuredClone(provenance)}:{}),
    criteria:structuredClone(graph.checks),
    result:structuredClone(result),
    findings:compileAcceptanceFindings(result,{worldRevisionId})
  };
}


export function replayAcceptanceEvidence(runtime,evidence,{unresolvedMutations=undefined}={}){
  if(!evidence||typeof evidence!=='object'||evidence.schema!=='agentscape.acceptance-evidence'||evidence.schemaVersion!==1) throw new TypeError('Unsupported acceptance evidence bundle');
  const graph=compileWorldAcceptance(evidence.criteria || []);
  const evidenceRevisionId=clean(evidence.worldRevisionId)||null;
  const currentRevisionId=clean(runtime?.currentWorldRevision?.revision?.id)||null;
  let bindingReason=null;
  if(evidenceRevisionId&&!currentRevisionId) bindingReason='CURRENT_REVISION_UNKNOWN';
  else if(!evidenceRevisionId&&currentRevisionId) bindingReason='EVIDENCE_REVISION_MISSING';
  else if(evidenceRevisionId&&currentRevisionId&&evidenceRevisionId!==currentRevisionId) bindingReason='WORLD_REVISION_CHANGED';

  let result;
  let changedCriteria=[];
  if(bindingReason){
    result={
      schema:SCHEMA,schemaVersion:VERSION,status:'world-incomplete',
      checks:[{id:'revision-binding',kind:'revision-binding',verified:false,reason:bindingReason,expected:evidenceRevisionId,actual:currentRevisionId}],
      verifiedCount:0,failedCount:1
    };
    changedCriteria=['revision-binding'];
  } else {
    result=evaluateWorldAcceptance(runtime,graph,{unresolvedMutations});
    const previous=new Map((evidence.result?.checks||[]).map((check)=>[check.id,check]));
    changedCriteria=result.checks.filter((check)=>{
      const before=previous.get(check.id);
      if(!before) return true;
      return JSON.stringify([before.verified,before.reason??null,before.actual??null])!==JSON.stringify([check.verified,check.reason??null,check.actual??null]);
    }).map((check)=>check.id);
  }

  const bundle=buildAcceptanceEvidenceBundle(graph,result,{
    worldRevisionId:currentRevisionId||evidenceRevisionId||null,
    source:'acceptance-replay',
    provenance:runtime?.currentWorldRevision?.provenance || evidence.provenance || null
  });
  return {
    ...result,
    replay:{
      status:bindingReason?'stale':'replayed',
      ...(bindingReason?{reason:bindingReason}:{}),
      evidenceRevisionId,currentRevisionId,
      previousStatus:evidence.result?.status || null,
      changedCriteria
    },
    acceptanceBundle:bundle
  };
}
