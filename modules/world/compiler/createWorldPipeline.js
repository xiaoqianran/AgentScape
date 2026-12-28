import { repairArticulatedLayout } from './RepairArticulatedLayout.js';
import { verifyArticulatedLayout, verifyBuildAsset } from './ArticulatedLayout.js';
import { PipelineEngine } from './PipelineEngine.js';
import { compileWorldIR, compileWorldInput } from './WorldCompilation.js';
import { assetAdmission } from '../../asset/model/admission.js';
import { composeNearPlacement, composeObservedNearPlacement, composeWorldLayout, composeAccessLayout, verifyAccessLayout } from './WorldComposer.js';
import { buildAcceptanceEvidenceBundle, evaluateWorldAcceptance } from '../verification/WorldAcceptance.js';
import { buildWorldRevisionContext } from '../spec/WorldRevision.js';
import { compileAdmissionFindings } from '../verification/Finding.js';
import { admitWorldBehavior } from './WorldBehaviorCompiler.js';
import { admitWorldPhysics } from './WorldPhysicsAdmission.js';
import { assetIdFromRef, createAssetRef } from '../../asset/model/AssetRef.js';
import { evaluateWorldAdmission } from './WorldAdmission.js';
import { commitWorldAuthority } from '../runtime/WorldAuthority.js';
import { resolveObservedEntity } from '../runtime/ObservedEntity.js';
import { physicsManifestForUniformScale } from '../runtime/ObjectTransform.js';

const executionAdmissionRejected=(state)=>[
  state.reports.assetAdmission,
  state.reports.layoutAdmission,
  state.reports.behaviorAdmission,
  state.reports.physicsAdmission,
  state.reports.relationAdmission
].some((admission)=>admission?.status==='rejected');

const validationNotEvaluated=()=>({
  status:'not-evaluated',reason:'UPSTREAM_ADMISSION_REJECTED',
  counts:{hard:0,advisory:0},hard:[],advisory:[],findings:[]
});

const admissionNotEvaluated=(reason='UPSTREAM_ADMISSION_REJECTED',extra={})=>({
  status:'not-evaluated',reason,...extra
});

const resolveCanonicalAsset = async (runtime, request) => {
  const query = request.query || request.type || request.assetId || '';
  // Canonical World compilation may consume an already-published Asset even when
  // the retry revision preserves generation provenance. It must never invoke a
  // Provider itself; generation happens in the Runtime orchestration boundary.
  if (request.assetId && runtime.assetModule.hasAsset(request.assetId)) {
    const manifest = runtime.assetModule.getManifest(request.assetId);
    return { status: 'found', query, assets: [runtime.assetModule.catalog?.summary?.(manifest) || { id: manifest.id }] };
  }
  if (request.generate || request.provider) {
    return {
      status: 'generation_outside_world',
      query,
      assets: [],
      hint: 'Generate and publish the Asset before compiling canonical WorldIR.'
    };
  }
  if (runtime.assetModule.catalog?.resolveExisting) {
    return runtime.assetModule.catalog.resolveExisting(query, { assetId: request.assetId || null, limit: 5 });
  }
  return { status: 'missing', query, assets: [] };
};

const resolveLegacyAsset = (runtime, request) => {
  if (typeof runtime.generation?.resolveAssetRequest !== 'function') {
    const query=request.query || request.type || request.assetId || '';
    return Promise.resolve(runtime.assetModule.catalog.resolveExisting(query,{assetId:request.assetId || null,limit:5}));
  }
  return runtime.generation.resolveAssetRequest({
    query:request.query || request.type || '',
    generate:request.generate ?? false,
    ...(request.id ? {instanceId:request.id} : {}),
    ...(request.provider ? {provider:request.provider} : {}),
    ...(request.assetId ? {assetId:request.assetId} : {})
  });
};

const createPipeline=(runtime,compileInput,resolveAsset)=>{
  const pipeline = new PipelineEngine({ events: runtime.events, trace: runtime.trace });

  pipeline.register('normalize_spec', async (state) => {
    const compilation = compileInput(state.input);
    const worldIR = compilation.worldIR;
    state.artifacts.compilation = compilation;
    state.artifacts.worldIR = structuredClone(worldIR);
    if(compilation.compatibility?.worldSpec) state.artifacts.worldSpec=structuredClone(compilation.compatibility.worldSpec);
    state.artifacts.behaviorBundle = structuredClone(compilation.behaviorBundle);
    state.artifacts.physicsRequirements = structuredClone(compilation.physicsRequirements);
    return state;
  });

  pipeline.register('resolve_assets', async (state) => {
    const requests = state.artifacts.compilation?.assetRequests || [];
    const entities = state.artifacts.compilation?.entities || [];
    const resolved = [];
    const resolutions = [];
    for (let index=0; index<entities.length; index++) {
      const request = requests[index] || {};
      const entity = entities[index] || {};
      const existingAssetId = assetIdFromRef(entity.assetRef);
      if (existingAssetId && runtime.assetModule.hasAsset(existingAssetId)) {
        resolved.push({ ...entity, assetRef:createAssetRef(existingAssetId), status:'found' });
        resolutions.push({ id:entity.id || null, query:request.query || existingAssetId, status:'found', assetId:existingAssetId });
        continue;
      }
      const result = await resolveAsset(runtime, request);
      const match = result.assets?.[0];
      const assetId = match?.id || null;
      resolved.push({ ...entity, ...(assetId ? { assetRef:createAssetRef(assetId) } : {}), status:result.status });
      resolutions.push({ id:entity.id || null, query:request.query || request.type || request.assetId || '', status:result.status, ...(assetId ? { assetId } : {}) });
    }
    state.artifacts.assets = resolved;
    state.artifacts.assetResolutions = resolutions;
    return state;
  });

  pipeline.register('asset_admission', async (state) => {
    const assets=state.artifacts.assets || [];
    const resolutions=state.artifacts.assetResolutions || [];
    const unresolved=resolutions.filter((item)=>!item.assetId);
    const provisional=[];
    const checks = new Map();
    for (const item of assets) {
      const assetId=assetIdFromRef(item.assetRef);
      if (!assetId || !runtime.assetModule.hasAsset(assetId)) continue;
      const manifest=runtime.assetModule.getManifest(assetId);
      const checkedManifest = await verifyBuildAsset(runtime.assetModule, assetId, manifest, checks);
      const admission = assetAdmission(checkedManifest);
      if (admission.status==='provisional') provisional.push({ assetId, reasons:[...admission.reasons] });
      if (admission.status==='rejected') {
        const resolution=resolutions.find((entry)=>entry.id===item.id) || {id:item.id || null,query:'',status:'asset_rejected'};
        unresolved.push({...resolution,status:'asset_rejected'});
      }
    }
    state.reports.assetAdmission={
      status:unresolved.length?'rejected':provisional.length?'provisional':'ready',
      unresolved:unresolved.map((item)=>({ id:item.id || null, query:item.query, status:item.status })),
      provisional,
      ...(checks.size ? { articulationChecks:[...checks.values()] } : {})
    };
    return state;
  });

  pipeline.register('compose_layout', async (state) => {
    if (state.reports.assetAdmission?.status==='rejected') {
      state.reports.layoutAdmission=admissionNotEvaluated('UPSTREAM_ASSET_ADMISSION_REJECTED',{placements:[],issues:[],observationAnchors:[]});
      return state;
    }
    const assets=state.artifacts.assets || [];
    const relations=state.artifacts.compilation?.relations || [];
    const observationRelations=relations.filter((relation)=>relation.anchor?.kind==='observation');
    const anchoredSubjects=new Set(observationRelations.map((relation)=>relation.subject));
    const regularAssets=assets.filter((item)=>!anchoredSubjects.has(item.id));
    // Prepare the same collider scale used by spawn, once per resolved entity.
    const prepared=new Map();
    for(const item of assets){
      const assetId=assetIdFromRef(item.assetRef);
      if(!assetId)continue;
      const manifest=runtime.assetModule.getManifest(assetId);
      try{
        prepared.set(item,item.scale===undefined?manifest:physicsManifestForUniformScale(manifest,item.scale));
      }catch(error){
        if(!error.code)throw error;
        state.reports.layoutAdmission={status:'rejected',reason:error.code,placements:[],issues:[{id:item.id||null,assetId,reason:error.code}],observationAnchors:[]};
        return state;
      }
    }
    const access=state.artifacts.worldIR?.spatial?.accessLayout;
    const compose=access?composeAccessLayout:composeWorldLayout;
    const base=compose(regularAssets,{
      ...(access?{access}:{}),
      getManifest:(assetId,item)=>prepared.get(item) || runtime.assetModule.getManifest(assetId),
      poseClear:(manifest,position,options)=>options?runtime.physics.checkManifestPose(manifest,position,options):runtime.physics.checkManifestPose(manifest,position),
      layout:runtime.environment?.layout
    });
    if(base.status==='rejected'){
      state.reports.layoutAdmission={...base,observationAnchors:[]};
      return state;
    }
    const placements=[...(base.placements || [])],issues=[...(base.issues || [])],observationAnchors=[];
    const occupied=[];
    for(const placement of placements){
      const asset=assets.find((item)=>item.id===placement.id);
      const assetId=assetIdFromRef(asset?.assetRef);
      if(assetId) occupied.push({id:placement.id,manifest:prepared.get(asset),position:[...placement.position],quaternion:asset.quaternion});
    }
    let provisional=base.status==='provisional';
    for(const relation of observationRelations){
      const asset=assets.find((item)=>item.id===relation.subject);
      const assetId=assetIdFromRef(asset?.assetRef);
      const resolution=resolveObservedEntity(runtime.sceneGraph,relation.anchor);
      if(!assetId || resolution.status!=='resolved'){
        const reason=!assetId?'OBSERVATION_ANCHOR_SUBJECT_UNRESOLVED':'OBSERVATION_ANCHOR_NOT_FOUND';
        const issue={id:relation.subject,assetId:assetId || null,reason,selector:structuredClone(relation.anchor),resolution};
        state.reports.layoutAdmission={status:'rejected',reason,placements,issues:[...issues,issue],observationAnchors};
        return state;
      }
      const manifest=prepared.get(asset);
      const result=composeObservedNearPlacement(manifest,resolution.entity,{
        layout:runtime.environment?.layout,
        poseClear:(candidate,position,options)=>options?runtime.physics.checkManifestPose(candidate,position,options):runtime.physics.checkManifestPose(candidate,position),
        quaternion:asset.quaternion,distance:relation.distance,
        occupied
      });
      if(!result.checked){
        const issue={id:relation.subject,assetId,reason:result.reason,selector:structuredClone(relation.anchor),resolution,details:result};
        state.reports.layoutAdmission={status:'rejected',reason:result.reason,placements,issues:[...issues,issue],observationAnchors};
        return state;
      }
      const placement={
        id:relation.subject,assetId,position:[...result.position],mode:result.mode,
        radius:result.radius,
        coverage:result.coverage,
        anchor:{kind:'observation',selector:structuredClone(relation.anchor),observedEntityId:resolution.entity.id,observationId:resolution.entity.observationId || null}
      };
      placements.push(placement);
      occupied.push({id:relation.subject,manifest,position:[...result.position],quaternion:asset.quaternion});
      observationAnchors.push({
        subject:relation.subject,selector:structuredClone(relation.anchor),status:'resolved',
        observedEntityId:resolution.entity.id,observationId:resolution.entity.observationId || null,label:resolution.entity.label,
        candidateCount:resolution.candidateCount,selection:resolution.selection,confidence:resolution.entity.confidence ?? null,
        position:[...result.position],distance:result.distance,collisionVerified:result.collisionVerified===true,coverage:result.coverage
      });
      if(result.status==='provisional') provisional=true;
    }
    const report={
      status:provisional?'provisional':'ready',
      reason:provisional?'LAYOUT_PROVISIONAL':null,
      placements,issues,observationAnchors,
      ...(base.access?{access:base.access,attempts:base.attempts}:{})
    };
    state.reports.layoutAdmission=report;
    const placementById=new Map(placements.map((placement)=>[placement.id,placement]));
    state.artifacts.assets=assets.map((item)=>{
      const placement=placementById.get(item.id);
      return placement ? {...item,position:[...placement.position],placement:{mode:placement.mode,coverage:placement.coverage,...(placement.anchor?{anchor:structuredClone(placement.anchor)}:{})}} : item;
    });
    return state;
  });

  pipeline.register('behavior_admission', async (state) => {
    if(state.reports.assetAdmission?.status==='rejected'){
      state.reports.behaviorAdmission=admissionNotEvaluated('UPSTREAM_ASSET_ADMISSION_REJECTED',{issues:[]});
      return state;
    }
    state.reports.behaviorAdmission=admitWorldBehavior(state.artifacts.behaviorBundle,{resolvedAssets:state.artifacts.assets||[],getManifest:(assetId)=>runtime.assetModule.getManifest(assetId)});
    return state;
  });

  pipeline.register('physics_admission', async (state) => {
    if(state.reports.assetAdmission?.status==='rejected'){
      state.reports.physicsAdmission=admissionNotEvaluated('UPSTREAM_ASSET_ADMISSION_REJECTED',{backend:null,requirements:structuredClone(state.artifacts.physicsRequirements?.requirements||[]),issues:[]});
      return state;
    }
    state.reports.physicsAdmission=admitWorldPhysics(state.artifacts.physicsRequirements,{profile:runtime.physics?.profile?.()||null,resolvedAssets:state.artifacts.assets||[],getManifest:(assetId)=>runtime.assetModule.getManifest(assetId)});
    return state;
  });

  pipeline.register('instantiate', async (state) => {
    const spawned = [];
    if (state.reports.assetAdmission?.status==='rejected' || state.reports.layoutAdmission?.status==='rejected' || state.reports.behaviorAdmission?.status==='rejected' || state.reports.physicsAdmission?.status==='rejected') {
      state.artifacts.spawned=spawned;
      return state;
    }
    for (const request of state.artifacts.assets || []) {
      const assetId=assetIdFromRef(request.assetRef);
      if (!assetId) continue;
      const options={position:request.position || [0,0,0],id:request.id,
        ...(request.quaternion?{quaternion:request.quaternion}:{}),...(request.scale!==undefined?{scale:request.scale}:{})};
      if(request.initialState && Object.keys(request.initialState).length) options.initialState=structuredClone(request.initialState);
      const id = await runtime.spawn(assetId, options);
      spawned.push(id);
    }
    state.artifacts.spawned = spawned;
    return state;
  });

  pipeline.register('apply_relations', async (state) => {
    if (state.reports.assetAdmission?.status==='rejected' || state.reports.layoutAdmission?.status==='rejected' || state.reports.behaviorAdmission?.status==='rejected' || state.reports.physicsAdmission?.status==='rejected') {
      state.reports.relationAdmission=admissionNotEvaluated('UPSTREAM_ADMISSION_REJECTED',{applied:[],issues:[]});
      return state;
    }
    const applied=[],issues=[];
    state.reports.relationAdmission={status:'ready',applied,issues};
    for (const relation of state.artifacts.compilation?.relations || []) {
      if (relation.predicate === 'ON') {
        const result=runtime.interactions.place(relation.subject,relation.object,{surfaceId:relation.surfaceId,silent:true});
        applied.push({...relation,result});
        continue;
      }
      if (relation.predicate === 'INSIDE') {
        const result=runtime.interactions.placeInside(relation.subject,relation.object,{receptacleId:relation.receptacleId,silent:true});
        if (result.status !== 'inside' || result.containmentVerified !== true) {
          issues.push({...relation,reason:result.reason || 'INSIDE_NOT_VERIFIED',details:result});
          state.reports.relationAdmission={status:'rejected',reason:result.reason || 'INSIDE_NOT_VERIFIED',applied,issues};
          return state;
        }
        applied.push({...relation,result});
        continue;
      }
      if (relation.predicate === 'NEAR' && relation.anchor?.kind==='observation') {
        const evidence=state.reports.layoutAdmission?.observationAnchors?.find((item)=>item.subject===relation.subject);
        if(!evidence){
          const reason='OBSERVATION_ANCHOR_EVIDENCE_MISSING';
          issues.push({...relation,reason});
          state.reports.relationAdmission={status:'rejected',reason,applied,issues};
          return state;
        }
        applied.push({...relation,status:'compiled-before-spawn',position:[...evidence.position],observedEntityId:evidence.observedEntityId,observationId:evidence.observationId,selection:evidence.selection,collisionVerified:evidence.collisionVerified});
        continue;
      }
      if (relation.predicate === 'NEAR') {
        const subject=runtime.store.get(relation.subject),target=runtime.store.get(relation.object);
        const targetPosition=target.object.position.toArray();
        const subjectRequest=state.artifacts.assets.find(item=>item.id===relation.subject);
        const targetRequest=state.artifacts.assets.find(item=>item.id===relation.object);
        const subjectManifest=subjectRequest?.scale===undefined?subject.manifest:physicsManifestForUniformScale(subject.manifest,subjectRequest.scale);
        const targetManifest=targetRequest?.scale===undefined?target.manifest:physicsManifestForUniformScale(target.manifest,targetRequest.scale);
        const result=composeNearPlacement(subjectManifest,targetManifest,targetPosition,{
          subjectY:subject.object.position.y,distance:relation.distance,
          subjectQuaternion:subjectRequest?.quaternion,targetQuaternion:targetRequest?.quaternion,
          poseClear:(manifest,position,options)=>runtime.physics.checkManifestPose(manifest,position,{excludeIds:[relation.subject],...options})
        });
        if (!result.checked) {
          issues.push({...relation,reason:result.reason,details:result});
          state.reports.relationAdmission={status:'rejected',reason:result.reason,applied,issues};
          return state;
        }
        runtime.interactions.move(relation.subject,result.position,{silent:true});
        applied.push({...relation,position:result.position,distance:result.distance,mode:result.mode});
      }
    }
    runtime.sceneGraph.changed();
    return state;
  });

  pipeline.register('validate', async (state) => {
    state.reports.validation=executionAdmissionRejected(state)?validationNotEvaluated():runtime.validator.run({worldRevisionId:state.artifacts.worldIR?.revision?.id || null});
    return state;
  });

  pipeline.register('repair', async (state) => {
    if(executionAdmissionRejected(state)){
      state.reports.validationAfterRepair=state.reports.validation || validationNotEvaluated();
      return state;
    }
    const report=state.reports.validation || runtime.validator.run({worldRevisionId:state.artifacts.worldIR?.revision?.id || null});
    if(report.counts.hard){
      state.reports.repair=await runtime.repair.repair(report,{worldRevisionId:state.artifacts.worldIR?.revision?.id || null,silent:true});
      state.reports.validationAfterRepair=runtime.validator.run({worldRevisionId:state.artifacts.worldIR?.revision?.id || null});
    } else state.reports.validationAfterRepair=report;
    return state;
  });

  pipeline.register('finalize', async (state) => {
    runtime.sceneGraph.update();
    let validation=state.reports.validationAfterRepair || state.reports.validation || (executionAdmissionRejected(state)?validationNotEvaluated():runtime.validator.run({worldRevisionId:state.artifacts.worldIR?.revision?.id || null}));
    const assetAdmission=state.reports.assetAdmission || { status:'ready', unresolved:[], provisional:[] };
    let layoutAdmission=state.reports.layoutAdmission || {status:'ready',placements:[],issues:[]};
    const relationAdmission=state.reports.relationAdmission || admissionNotEvaluated('RELATION_STAGE_NOT_RUN',{applied:[],issues:[]});
    const behaviorAdmission=state.reports.behaviorAdmission || {status:'ready',issues:[]};
    const physicsAdmission=state.reports.physicsAdmission || {status:'ready',backend:null,requirements:[],issues:[]};
    if (!executionAdmissionRejected(state) && !validation.counts.hard) {
      const reports = new Map((assetAdmission.articulationChecks || []).map(report => [report.assetId, report]));
      const original = layoutAdmission.status === 'provisional' ? structuredClone(layoutAdmission) : null;
      verifyArticulatedLayout(runtime, layoutAdmission, reports);
      if (original && layoutAdmission.status === 'provisional' && assetAdmission.status === 'ready') {
        const repaired = await repairArticulatedLayout(runtime, state, original, reports);
        if (repaired) {
          validation = state.reports.validationAfterRepair = repaired;
          layoutAdmission = state.reports.layoutAdmission;
        }
      }
    }
    if(layoutAdmission.access&&!executionAdmissionRejected(state)&&!validation.counts.hard){
      layoutAdmission=await verifyAccessLayout(runtime,layoutAdmission);
      state.reports.layoutAdmission=layoutAdmission;
    }
    const worldIR=state.artifacts.worldIR;
    const acceptanceGraph=state.artifacts.compilation?.acceptanceGraph || null;
    const upstreamAdmissionRejected=[assetAdmission,layoutAdmission,behaviorAdmission,physicsAdmission,relationAdmission]
      .some((admission)=>admission.status==='rejected');
    let worldAcceptance=null;
    delete state.artifacts.acceptanceEvidence;
    if(acceptanceGraph){
      if(upstreamAdmissionRejected){
        worldAcceptance={status:'not-evaluated',reason:'UPSTREAM_ADMISSION_REJECTED'};
        state.reports.worldAcceptance=structuredClone(worldAcceptance);
      } else {
        worldAcceptance=evaluateWorldAcceptance(runtime,acceptanceGraph,{unresolvedMutations:undefined,worldRevisionId:worldIR?.revision?.id || null,validationEvidence:validation});
        state.reports.worldAcceptance=worldAcceptance;
        const bundle=buildAcceptanceEvidenceBundle(acceptanceGraph,worldAcceptance,{worldRevisionId:worldIR?.revision?.id || null,source:'world-pipeline',provenance:worldIR?.provenance || null});
        state.artifacts.acceptanceEvidence=structuredClone(bundle);
        runtime.trace?.emit?.('world.acceptance',{bundle:structuredClone(bundle)},{actor:'world-pipeline'});
      }
    }
    const worldAdmission=evaluateWorldAdmission({
      validation,acceptance:worldAcceptance,assetAdmission,layoutAdmission,behaviorAdmission,physicsAdmission,relationAdmission
    });
    const status=worldAdmission.status;
    state.reports.worldAdmission=worldAdmission;
    const admissionFindingOptions={worldRevisionId:worldIR?.revision?.id || null};
    const revisionFindings=[
      ...(validation.findings||[]).filter((finding)=>finding.severity==='hard'),
      ...compileAdmissionFindings(assetAdmission,{stage:'asset',...admissionFindingOptions}),
      ...compileAdmissionFindings(layoutAdmission,{stage:'layout',...admissionFindingOptions}),
      ...compileAdmissionFindings(behaviorAdmission,{stage:'behavior',...admissionFindingOptions}),
      ...compileAdmissionFindings(physicsAdmission,{stage:'physics',...admissionFindingOptions}),
      ...compileAdmissionFindings(relationAdmission,{stage:'relation',...admissionFindingOptions}),
      ...(state.artifacts.acceptanceEvidence?.findings||[])
    ];
    if(status==='rejected'&&revisionFindings.length) state.artifacts.revisionContext=buildWorldRevisionContext(worldIR,revisionFindings);
    if(status!=='rejected'){
      commitWorldAuthority(runtime,{
        worldIR,
        behaviorBundle:state.artifacts.behaviorBundle,
        physicsRequirements:state.artifacts.physicsRequirements,
        acceptanceBundle:state.artifacts.acceptanceEvidence || null
      });
    }
    state.artifacts.scene = runtime.serialize({ name: worldIR?.intent?.name || 'Generated World' });
    return state;
  });

  return pipeline;
};

export function createCanonicalWorldPipeline(runtime){return createPipeline(runtime,compileWorldIR,resolveCanonicalAsset);}

// Backward-compatible boundary for direct callers that still submit WorldSpec.
export function createWorldPipeline(runtime){return createPipeline(runtime,compileWorldInput,resolveLegacyAsset);}
