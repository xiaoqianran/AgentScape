import { commitPose, scenePose } from '../../modules/world/runtime/ObjectTransform.js';
import {worldProvenanceEpoch,identifyWorldEvidenceSubject,recordWorldEvidence} from '../../modules/world/runtime/WorldProvenance.js';
import {commerceCommandSchema,commerceMutation,commerceStatus} from '../../modules/commerce/CommerceSystem.js';
import { createRequestWindow } from './RequestWindow.js';
import { notifyObserver } from '../../foundation/notifyObserver.js';
import { assetAdmission } from '../../modules/asset/model/admission.js';
import { recipeSchema, glbInputSchema, threeCodeInputSchema, compiledCodeInputSchema } from '../../modules/asset/model/AssetInputContracts.js';
import { mechanicalDraftSchema } from '../../modules/asset/model/MechanicalAssetDraft.js';
import { prepareThreeCodeAsset, prepareEmbeddedCodeAsset } from '../programmatic-assets/ThreeCodeAsset.js';
import { sceneTransformSchema } from './SceneProject.js';
import { applySchema, modelSchema, operations, ref, sceneError, diagnostic, transformTransactionSchema } from './SceneContracts.js';
import { capturePrefab, planPrefab, preflightPrefab, prefabRequestSchema } from './ScenePrefab.js';
import { npcCommandSchema } from '../../modules/world/runtime/WorldNpcSystem.js';
import { keyframeCommandSchema } from '../../modules/world/runtime/simulation/WorldKeyframes.js';

function resolveSceneAsset(world, asset, requested) {
  ref.parse(asset);
  let key = asset.startsWith('builtin://') ? asset.slice(10) : `asset_${asset.slice('asset://sha256/'.length)}`;
  if (!world.assetModule.hasAsset(key) && asset.startsWith('asset://sha256/')) {
    const published = `pa_${asset.slice('asset://sha256/'.length)}`;
    if (world.assetModule.hasAsset(published)) key = published;
  }
  if (!world.assetModule.hasAsset(key)) throw sceneError('ASSET_UNAVAILABLE');
  const manifest = world.assetModule.getManifest(key);
  const physicalParts=Object.values(manifest.parts || {}).some(part=>part.physics?.colliders?.length && part.joint);
  if (requested !== 'visual' && !manifest.physics?.colliders?.length && !physicalParts) throw sceneError('CAPABILITY_UNAVAILABLE');
  if (requested === 'interactive' && !manifest.actions?.length && !physicalParts && manifest.physics?.body!=='dynamic') throw sceneError('CAPABILITY_UNAVAILABLE');
  if (assetAdmission(manifest).status === 'rejected') throw sceneError('ASSET_REJECTED');
  return key;
}

export async function spawnSceneModel(world, model) {
  if (world.store.has(model.id) || world.projectCapabilities.has(model.id)) throw sceneError('DUPLICATE_ID');
  const key = resolveSceneAsset(world, model.asset, model.level);
  const transform = model.transform || sceneTransformSchema.parse({ position: model.position });
  const spawned = await world.commands.spawn(key, { id: model.id, ...transform });
  if(model.purposes)world.store.get(model.id).purposes=structuredClone(model.purposes);
  if(model.interactionPoints)world.store.get(model.id).interactionPoints=structuredClone(model.interactionPoints);
  return { id: model.id, spawned, admission: assetAdmission(world.assetModule.getManifest(key)) };
}

/** Scene edit operations and request deduplication. All mutations remain in WorldRuntime. */
export function createSceneEditService(world, { exclusive, assertOpen, assertIdle, getRevision, result, codeExecutor, codeGLTFLoader, nativeEditables = null, hasPurposeRecipe }) {
  const requestWindow = createRequestWindow({ conflictCode:'REQUEST_CONFLICT', limitCode:'REQUEST_LIMIT' });
  const resolveAssetId = (asset, requested) => resolveSceneAsset(world, asset, requested);
  const assertEditable = key => {
    if (!world.store.has(key)) throw sceneError('OBJECT_NOT_FOUND');
    if (world.store.get(key).state?.heldBy || world.interactions?.isHeld?.(key) || world.interactions?.carry?.agentHeld?.has(key)) throw sceneError('OBJECT_HELD');
  };
  const executeEditOperation = async (op, batch = null) => {
    if(op.type==='editNative'){
      return world.exclusiveMutation('scene:editNative', () => {
        if(!nativeEditables)throw sceneError('NATIVE_EDIT_UNAVAILABLE');
        if(world.history.pending||world.history.suspended||world.history.applying)
          throw sceneError('WORLD_MUTATION_BUSY');
        const keys=Object.keys(op.changes);
        const before=nativeEditables.captureEdit(op.id,keys);
        let value;
        try{
          value=nativeEditables.edit(op.id,op.changes);
          const after=nativeEditables.captureEdit(op.id,keys);
          // This shares the Runtime history timeline with managed add/remove/transform.
          // Undo/redo is one Runtime-exclusive operation and restores override ownership.
          world.history.recordExternal('scene:editNative',before,after,
            snapshot=>nativeEditables.restoreEdit(snapshot),{source:'scene-api',id:op.id});
        }catch(error){
          nativeEditables.restoreEdit(before);
          throw error;
        }
        world.events.emit('native.edit.changed',{id:op.id,properties:keys},{isolateListeners:true});
        return result(op.type,value,{id:op.id});
      }, batch);
    }
    if (op.type === 'replaceAsset') {
      assertEditable(op.id); const key = resolveAssetId(op.asset, op.level);
      return result(op.type, await world.commands.replaceAsset(op.id, key, batch), { id: op.id, admission: assetAdmission(world.assetModule.getManifest(key)) });
    }
    const provenanceEpoch=worldProvenanceEpoch(world),beforeRevision=getRevision(),targetId=op.model?.id||op.id;
    const prior=provenanceEpoch&&targetId?identifyWorldEvidenceSubject(world,targetId):null;
    const value = await world.mutate(`scene:${op.type}`, async () => {
      if(op.type==='setPresentation')return world.presentation.replace(op.presentation);
      if (op.type === 'add') {
        return spawnSceneModel(world, op.model);
      }
      assertEditable(op.id);
      return op.type === 'remove' ? world.commands.remove(op.id) : world.commands.transform(op.id, op.transform, { source: 'scene-api' });
    }, {}, {batch,transformOnly:op.type === 'setTransform'});
    if(provenanceEpoch&&provenanceEpoch===worldProvenanceEpoch(world)&&targetId&&getRevision()>beforeRevision){
      const subject=identifyWorldEvidenceSubject(world,targetId)??prior;
      if(subject)recordWorldEvidence(world,{kind:'scene.edit-committed',subject,evidence:{operation:op.type,beforeRevision,afterRevision:getRevision()}});
    }
    return result(op.type, value, { id: op.model?.id || op.id, admission: value?.admission || null });
  };
  const editor = {
    async npc(input,{requestId,expectedRevision}={}){
      const args=npcCommandSchema.parse(input);assertOpen();
      if(args.operation==='status')return result('npc.status',world.npcs.status());
      if(['catalog','preview','repair-context','preview-repair','replay'].includes(args.operation))return exclusive(async()=>{
        if(expectedRevision!=null&&expectedRevision!==getRevision())throw sceneError('REVISION_CONFLICT');
        return result('npc.'+args.operation,await world.npcs.command(args),{mutation:'none'});
      });
      if(['apply-plan','apply-repair','set-auto-repair'].includes(args.operation)&&expectedRevision==null)throw sceneError('REVISION_REQUIRED');
      const signature=JSON.stringify({npc:args,expectedRevision}),replay=requestWindow.replay(requestId,signature);
      if(replay)return structuredClone(await replay);
      if(requestId)requestWindow.ensureCapacity();
      const promise=exclusive(async()=>{
        if(expectedRevision!=null&&expectedRevision!==getRevision())throw sceneError('REVISION_CONFLICT');
        const revision=getRevision();
        if(args.operation==='step'){
          const wasRunning=world.simulation.running;world.simulation.pause();let advanced=0;
          try{
            for(;advanced<args.steps;advanced++){
              if(world.disposed||world.simulation.step().skipped)break;
              if((advanced+1)%12===0)await new Promise(resolve=>setTimeout(resolve,0));
              else await Promise.resolve();
            }
          }finally{if(wasRunning&&!world.disposed&&!world.faultCode)world.simulation.play();}
          return result('npc.step',{...world.npcs.status(),advanced},{mutation:'none'});
        }
        const value=await world.mutate('scene:npc:'+args.operation,()=>world.npcs.command(args),{source:'npc',actorId:args.actorId});
        return result('npc.'+args.operation,value,{mutation:getRevision()===revision?'none':'committed'});
      });
      if(requestId)requestWindow.track(requestId,signature,promise);
      return structuredClone(await promise);
    },
    async commerce(input,{requestId,expectedRevision}={}) {
      const args=commerceCommandSchema.parse(input);
      assertOpen();
      if(args.operation==='status'){
        assertIdle();
        return result('commerce.status',commerceStatus(world,args));
      }
      if(!requestId)throw sceneError('REQUEST_ID_REQUIRED');
      const signature=JSON.stringify({commerce:args,expectedRevision});
      const replay=requestWindow.replay(requestId,signature);
      if(replay)return structuredClone(await replay);
      requestWindow.ensureCapacity();
      const promise=exclusive(async()=>{
        if(expectedRevision!=null && expectedRevision!==getRevision())throw sceneError('REVISION_CONFLICT');
        const revision=getRevision();
        const value=await world.mutate('scene:commerce:'+args.operation,()=>commerceMutation(world,args),{source:'commerce'});
        return result('commerce.'+args.operation,value,{mutation:getRevision()===revision?'none':'committed'});
      });
      requestWindow.track(requestId,signature,promise);
      return structuredClone(await promise);
    },
    async keyframes(input,{requestId,expectedRevision}={}){
      const args=keyframeCommandSchema.parse(input);assertOpen();
      const keyframes=world.timeline.keyframes;
      if(args.operation==='status')return result('keyframes.status',keyframes.status());
      const signature=JSON.stringify({keyframes:args,expectedRevision}),replay=requestWindow.replay(requestId,signature);
      if(replay)return structuredClone(await replay);
      if(requestId)requestWindow.ensureCapacity();
      const promise=exclusive(async()=>{
        if(expectedRevision!=null&&expectedRevision!==getRevision())throw sceneError('REVISION_CONFLICT');
        const revision=getRevision();
        if(args.operation==='step'){
          if(!keyframes.playing)throw sceneError('KEYFRAME_NOT_PLAYING');
          let advanced=0;
          for(;advanced<args.steps&&keyframes.playing;advanced++){
            if(world.simulation.step().skipped)break;
          }
          return result('keyframes.step',{...keyframes.status(),advanced},{mutation:'none'});
        }
        const value=await world.mutate('scene:keyframes:'+args.operation,()=>keyframes.command(args),{source:'keyframes'});
        return result('keyframes.'+args.operation,value,{mutation:getRevision()===revision?'none':'committed'});
      });
      if(requestId)requestWindow.track(requestId,signature,promise);
      return structuredClone(await promise);
    },
    async prefab(input) {
      const args=prefabRequestSchema.parse(input);assertOpen();
      if(args.operation==='capture'){
        assertIdle();return result('prefab.capture',capturePrefab(world,args,resolveAssetId));
      }
      if(args.operation==='preflight'){
        assertIdle();
        if(args.expectedRevision!=null&&args.expectedRevision!==getRevision())throw sceneError('REVISION_CONFLICT');
        return result('prefab.preflight',preflightPrefab(world,args,resolveAssetId,hasPurposeRecipe),{mutation:'none'});
      }
      const signature=JSON.stringify(args),replay=requestWindow.replay(args.requestId,signature);
      if(replay)return structuredClone(await replay);
      if(args.requestId)requestWindow.ensureCapacity();
      const promise=exclusive(async()=>{
        if(args.expectedRevision!=null&&args.expectedRevision!==getRevision())throw sceneError('REVISION_CONFLICT');
        const plan=planPrefab(world,args,resolveAssetId);
        const value=await world.mutate('scene:instantiatePrefab',async()=>{
          const instances=[];
          for(const item of plan){
            const spawned=await world.commands.spawn(item.assetId,{id:item.id,...item.pose});
            const record=world.store.get(item.id);
            if(record?.assetId!==item.assetId||spawned?.status==='asset-rejected')throw sceneError('PREFAB_SPAWN_FAILED');
            if(item.purposes)record.purposes=structuredClone(item.purposes);
            if(item.interactionPoints)record.interactionPoints=structuredClone(item.interactionPoints);
            instances.push({memberId:item.memberId,id:item.id,asset:item.asset,admission:item.admission});
          }
          return {schema:'agentscape.prefab-instance',schemaVersion:1,instanceId:args.instanceId,committed:true,instances};
        },{prefab:args.prefab.name,instanceId:args.instanceId});
        return result('prefab.instantiate',value,{mutation:'committed',appliedCount:plan.length});
      });
      if(args.requestId)requestWindow.track(args.requestId,signature,promise);
      return structuredClone(await promise);
    },
    async apply(input) {
      const args = applySchema.parse(input), signature = JSON.stringify(args); assertOpen();
      const replay = requestWindow.replay(args.requestId, signature);
      if (replay) return structuredClone(await replay);
      if (args.requestId) requestWindow.ensureCapacity();
      const promise = exclusive(() => world.withEditBatch(async batch => {
        if (args.expectedRevision != null && args.expectedRevision !== getRevision()) throw sceneError('REVISION_CONFLICT');
        for (const op of args.operations) if (op.type === 'add') resolveAssetId(op.model.asset, op.model.level); else if (op.type === 'replaceAsset') resolveAssetId(op.asset, op.level);
        // Keep the documented partial-result semantics while coalescing spatial
        // relation rebuilds. Explicit graph reads inside an operation still update.
        return world.sceneGraph.batch(async () => {
          const applied = [];
          const initialRevision=getRevision();
          for (let i = 0; i < args.operations.length; i++) {
            try {
              const op = args.operations[i];
              applied.push(await executeEditOperation(op, batch));
            }
            catch (error) { return result('apply', { applied, failed: { index: i, diagnostic: diagnostic(error) }, notRun: args.operations.slice(i + 1).map((_, n) => i + n + 1) }, { status:'failed', mutation:world.faultCode ? 'unknown' : getRevision()!==initialRevision ? 'partial' : 'none', appliedCount:applied.length, failedIndex:i, diagnostics:[diagnostic(error)] }); }
          }
          return result('apply', { applied, failed: null, notRun: [] },{mutation:getRevision()!==initialRevision ? 'committed' : 'none',appliedCount:applied.length});
        });
      }));
      if (args.requestId) requestWindow.track(args.requestId, signature, promise);
      return structuredClone(await promise);
    },
    async transformTransaction(input) {
      const args = transformTransactionSchema.parse(input); assertOpen();
      const signature = JSON.stringify({ transformTransaction:args });
      const replay = requestWindow.replay(args.requestId, signature);
      if (replay) return structuredClone(await replay);
      requestWindow.ensureCapacity();
      const promise = exclusive(async () => {
        if (nativeEditables || world.simulation.running) throw sceneError('POSE_TRANSACTION_OFFLINE_ONLY');
        if (args.expectedRevision !== getRevision()) throw sceneError('REVISION_CONFLICT');
        const beforeRevision = getRevision();
        const checkpoint = [];
        let failedIndex = null;
        let transformed;
        try {
          transformed = await world.mutate('scene:transformTransaction', () => {
            const values = [];
            for (const [index, {id,transform}] of args.transforms.entries()) {
              try {
                assertEditable(id);
                const record = world.store.get(id);
                checkpoint.push({record,...scenePose(record)});
                values.push(world.commands.transform(id,transform,{source:'scene-api',poseOnly:true,notify:false}));
              } catch (error) {
                failedIndex = index;
                // Restore the scene nodes in place before the Runtime restores physics.
                // An unrelated resource must not be recreated on a failed pose change.
                for (const saved of checkpoint.reverse()) {
                  const {object} = saved.record;
                  object.position.fromArray(saved.position);
                  object.quaternion.fromArray(saved.quaternion);
                  commitPose(saved.record,object.position,object.quaternion,object.scale);
                  object.updateMatrixWorld(true);
                }
                throw error;
              }
            }
            return values;
          },{source:'scene-api'},{transformOnly:true});
        } catch (error) {
          // Quarantined/disposed worlds never produce a successful rollback receipt.
          if (world.faultCode || world.disposed || failedIndex === null || getRevision() !== beforeRevision) throw error;
          const failure = diagnostic(error);
          return result('transformTransaction',{rolledBack:true,failedIndex},
            {status:'failed',mutation:'none',appliedCount:0,failedIndex,diagnostics:[failure]});
        }
        const committed = getRevision() !== beforeRevision;
        if (committed) {
          // Physics and scene graph are already synchronized inside the mutation.
          // Only now invalidate navigation, before publishing committed poses.
          for (const { id } of transformed) notifyObserver('Pose transaction navigation invalidation failed',
            ()=>world.invalidateNavigationForObject(id,'object.transformed'));
          for (const { id, position, quaternion, scale, physicsRebuilt } of transformed)
            world.events.emit('object.transformed',{id,position,quaternion,scale,physicsRebuilt,source:'scene-api'},{isolateListeners:true});
        }
        return result('transformTransaction',{transforms:transformed},{mutation:committed?'committed':'none',appliedCount:transformed.length});
      });
      requestWindow.track(args.requestId, signature, promise);
      return structuredClone(await promise);
    },
    async prepareAsset(input) {
      const source=glbInputSchema.omit({review:true}).parse(input);
      return exclusive(()=>world.assetModule.prepareInteraction(source));
    },
    async screenAsset(input) {
      const {proposalId,hypothesisIds,...source}=input || {};
      const glb=glbInputSchema.omit({review:true}).parse(source);
      return exclusive(()=>world.assetModule.screenInteraction({...glb,proposalId,hypothesisIds}));
    },
    async addModel(input, { signal, switchToken, renderOnly = false } = {}) {
      const switching=world.ownsWorldSwitch?.(switchToken);
      if(!switching) assertIdle();
      const prepare=operation=>switching ? operation(switchToken) : exclusive(()=>world.withEditBatch(operation));
      // Explicit render-only is an SDK operation, not a changed interpretation
      // of the legacy minimum capability setting. Use a visual-only asset so
      // the existing spawn, inspect, and persistence paths cannot disagree.
      if (renderOnly) {
        if(input?.level && input.level!=='visual') throw sceneError('RENDER_ONLY_LEVEL_CONFLICT');
        const model=modelSchema.parse({...input,asset:'builtin://pending',level:'visual'});
        if(world.store.has(model.id)) throw sceneError('DUPLICATE_ID');
        return prepare(async batch=>{
          const source=input.asset;
          let resolved;
          if(typeof source==='string') {
            const key=resolveSceneAsset(world,source,'visual');
            const manifest=world.assetModule.getManifest(key);
            if(manifest.capabilityLevel==='visual' && !manifest.physics && !manifest.actions?.length && !Object.keys(manifest.parts||{}).length)
              resolved={asset:source,manifest};
            else {
              if(!['compiled','glb'].includes(manifest.source.kind)) throw sceneError('RENDER_ONLY_SOURCE_UNSUPPORTED');
              resolved=await world.assetModule.importGLB({bytes:await world.assetModule.readAssetBytes(key),level:'visual'});
            }
          } else if(source?.schema==='agentscape.asset-recipe') {
            const recipe=recipeSchema.parse(source);
            resolved=await world.assetModule.importRecipe({...recipe,capabilities:{level:'visual',actions:[]}});
          } else if(source?.kind==='glb') {
            const glb=glbInputSchema.parse(source);
            resolved=await world.assetModule.importGLB({bytes:glb.bytes,level:'visual'});
          } else throw sceneError('RENDER_ONLY_SOURCE_UNSUPPORTED');
          if(resolved.manifest.physics || resolved.manifest.actions?.length ||
             Object.keys(resolved.manifest.parts||{}).length || resolved.manifest.capabilityLevel!=='visual')
            throw sceneError('RENDER_ONLY_ASSET_CONFLICT');
          if(signal?.aborted) throw sceneError('BUILD_CANCELLED');
          return executeEditOperation({type:'add',model:{...model,asset:resolved.asset}},batch);
        });
      }
      if (typeof input?.asset !== 'string') {
        const source = input?.asset;
        if (['three-code','compiled-code'].includes(source?.kind)) {
          const code = source.kind==='three-code' ? threeCodeInputSchema.parse(source) : compiledCodeInputSchema.parse(source);
          const model = modelSchema.parse({ ...input, asset:'builtin://pending', level:input.level ?? (code.definition?.capabilityLevel || (code.definition ? 'physical' : 'visual')) });
          if (world.store.has(model.id)) throw sceneError('DUPLICATE_ID');
          return prepare(async batch => {
            const prepared = code.kind==='three-code'
              ? await prepareThreeCodeAsset(world.assetModule, codeExecutor, code, { signal, gltfLoader:codeGLTFLoader })
              : await prepareEmbeddedCodeAsset(world.assetModule, code, {gltfLoader:codeGLTFLoader});
            return prepared.install(async () => {
              if (signal?.aborted) throw sceneError('BUILD_CANCELLED');
              const added = await executeEditOperation({ type:'add', model:{...model,asset:prepared.asset} },batch);
              return {...added, execution:{status:code.kind==='three-code'?'succeeded':'not-requested'}, buildValidation:prepared.validation};
            });
          });
        }
        const glb = source?.kind === 'glb' ? glbInputSchema.parse(source) : null;
        const machine = source?.schema === 'agentscape.mechanical-draft' ? mechanicalDraftSchema.parse(source) : null;
        const recipe = glb || machine ? null : recipeSchema.parse(source);
        const requested = input.level ?? (machine ? machine.motions.length ? 'interactive' : 'physical' : glb ? glb.review ? 'physical' : 'visual' : recipe.capabilities.level);
        const model = modelSchema.parse({ ...input, asset: 'builtin://pending', level: requested });
        if (world.store.has(model.id)) throw sceneError('DUPLICATE_ID');
        const sourceEnvironment = world.environment;
        return prepare(async batch => {
          const resolved = machine ? await world.assetModule.importMechanicalDraft(machine)
            : glb ? await world.assetModule.importGLB({ ...glb, level: requested }) : await world.assetModule.importRecipe(recipe);
          if(world.environment!==sourceEnvironment)throw sceneError('SCENE_WORLD_CHANGED');
          const asset = machine ? 'asset://sha256/' + resolved.manifest.id.slice('asset_'.length) : resolved.asset;
          return executeEditOperation({ type: 'add', model: { ...model, asset } },batch);
        });
      }
      const op={type:'add',model:modelSchema.parse(input)};
      return switching ? executeEditOperation(op,switchToken) : applySingleOperation(op);
    },
    async setTransform(input) { return applySingleOperation(operations.parse({ ...input, type: 'setTransform' })); },
    async remove(input) { return applySingleOperation(operations.parse({ ...input, type: 'remove' })); },
    async replaceAsset(input) { return applySingleOperation(operations.parse({ ...input, type: 'replaceAsset' })); },
  };
  async function applySingleOperation(op) { const batch = await editor.apply({ operations: [op] }); if (batch.status === 'failed') throw sceneError(batch.diagnostics[0].code); return batch.value.applied[0]; }
  return { ...editor, dispose() { requestWindow.clear(); } };
}
