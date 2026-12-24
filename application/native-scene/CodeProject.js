import {documentBytes as maxProjectBytes, decodeResource} from './ProjectSize.js';
import * as THREE from 'three';
import { createScope } from '../../sdk/extras/scope.js';
import {createProjectRendering} from './ProjectRendering.js';
import * as z from 'zod/v4';
import {codeProjectIdPattern} from './CodeProjectIdentity.js';
import { semanticReviewsSchema } from './NativeSemanticReviews.js';
import { nativeEditableSnapshotSchema } from '../scene/NativeEditableContracts.js';
import { attachNativeScene } from './NativeSceneHost.js';
import { checkDocumentSize, exportRuntimeState, restoreRuntimeState } from '../scene/ScenePackage.js';
import { assetDigest, canonicalAssetJson } from '../../modules/asset/model/AssetInputContracts.js';
import { projectJson } from '../../modules/world/runtime/ProjectCapabilities.js';
import { compileCodeProjectModules, validateCodeFiles } from './CodeProjectModules.js';
import { prepareNativePhysics,applyNativePhysics } from '../../modules/world/runtime/NativePhysicsSnapshot.js';

export function checkCodeProjectSize(input,maxBytes=maxProjectBytes) {
  checkDocumentSize(input,maxBytes,'CODE_PROJECT_LIMIT');
}
const fail = code => Object.assign(new Error(code), { code });
const schema = z.object({
  schema: z.literal('agentscape.code-project'), schemaVersion: z.literal(1),
  id: z.string().regex(codeProjectIdPattern), name: z.string().min(1),
  source: z.string().min(1), entry:z.string().optional(), files:z.record(z.string(),z.string()).optional(),
  resources: z.record(z.string(), z.object({ mime: z.string(), base64: z.string() }).strict()).default({}),
  state: z.unknown().optional(), runtime: z.unknown().optional(),
  edits:nativeEditableSnapshotSchema.optional(),
  semanticReviews:semanticReviewsSchema.optional(),
  machines: z.object({schema:z.literal('agentscape.project-machine-state'),schemaVersion:z.literal(1),
    entities:z.record(z.string(),z.record(z.string(),z.unknown()))}).strict().optional(),
  integrity: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();
const digest = value => assetDigest(new TextEncoder().encode(canonicalAssetJson(value)));
const sourceDigest=project=>digest({source:project.source,entry:project.entry||null,files:project.files||{},resources:project.resources});

/** Parse and inspect without running any source. Budgets are host configuration. */
export async function parseCodeProject(input, { maxBytes = maxProjectBytes } = {}) {
  checkCodeProjectSize(input,maxBytes);
  const project = schema.parse(typeof input === 'string' ? JSON.parse(input) : structuredClone(input));
  const { integrity, ...payload } = project;
  if (integrity && await digest(payload) !== integrity) throw fail('CODE_PROJECT_INTEGRITY_MISMATCH');
  if ('state' in project) projectJson(project.state);
  if (project.machines) projectJson(project.machines);
  validateCodeFiles(project);
  return project;
}

async function importSource(source) {
  // A real ES module, not the serializable asset Worker. The caller has chosen
  // trusted project execution; custom shaders/functions/closures remain alive.
  if (typeof window === 'undefined') return import(/* @vite-ignore */ `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}#${crypto.randomUUID()}`);
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try { return await import(/* @vite-ignore */ url); } finally { URL.revokeObjectURL(url); }
}

/** Load a bundled ESM project exporting createProject(context). No paid provider. */
export async function openCodeProject({ project: input, container = null, authorized = false,
  autoStart = true, shouldRender = () => true, maxBytes, extensionCodecs = [], assetBaseUrl, assetModule = null, loadModule = importSource } = {}) {
  if (authorized !== true) throw fail('CODE_EXECUTION_AUTHORIZATION_REQUIRED');
  const project = await parseCodeProject(input, { maxBytes });
  const controller = new AbortController(), urls = new Map();
  const rendering=createProjectRendering(controller.signal);
  const scope=createScope(), snapshots={};
  const onDispose=scope.own;
  let instance, session, projectModule, frameId, closed = false, capturing = false, lastTime = null;
  let lastWallTime=null,paused=false,wasSimulationRunning=false,elapsedSeconds=0,frames=0;
  const mount = container && document.createElement('div');
  if (mount) mount.style.cssText = 'width:100%;height:100%';
  const resource = name => {
    if (urls.has(name)) return urls.get(name);
    if (!Object.hasOwn(project.resources,name)) throw fail('PROJECT_RESOURCE_NOT_FOUND');
    const item = project.resources[name];
    const bytes = decodeResource(item.base64);
    const url = URL.createObjectURL(new Blob([bytes], { type: item.mime })); urls.set(name, url); return url;
  };
  const release = () => {
    // Continue after a failed disposer, including when the factory never returned.
    for (const dispose of [scope.dispose, () => projectModule?.releaseProjectModules?.(),
      () => rendering.dispose(), ...Array.from(urls.values(),url=>()=>URL.revokeObjectURL(url)), () => mount?.remove()]) {
      try { dispose(); } catch (error) { console.error('PROJECT_CLEANUP_FAILED', error); }
    }
    urls.clear();
  };
  try {
    const engines={};
    const compiled = await compileCodeProjectModules(project,snapshots,engines);
    if (Object.keys(snapshots).length) {
      project.entry ??= 'main.js';
      project.files = {...project.files,...snapshots};
      checkCodeProjectSize(project,maxBytes);
    }
    projectModule = project.entry?.endsWith('.html')
      ? {createProject:async context=>(await import('./WebPageProject.js')).createWebPage(project,context)}
      : await loadModule(compiled);
    if (typeof projectModule.createProject !== 'function') throw fail('CODE_PROJECT_FACTORY_REQUIRED');
    instance = await projectModule.createProject({ THREE, container: mount, state: project.state === undefined ? undefined : projectJson(project.state), resource, rendering:rendering.api, signal: controller.signal, onDispose },engines);
    if (!instance || typeof instance !== 'object') throw fail('CODE_PROJECT_INSTANCE_INVALID');
    if (instance.update != null && typeof instance.update !== 'function') throw fail('CODE_PROJECT_UPDATE_INVALID');
    if(instance.onFixedStep!=null&&typeof instance.onFixedStep!=='function')throw fail('CODE_PROJECT_FIXED_STEP_INVALID');
    if(instance.renderer?.isWebGPURenderer)await instance.renderer.init();
    session = await attachNativeScene({ scene: instance.scene, camera: instance.camera, renderer: instance.renderer,
      sourceHints:instance.sourceHints instanceof WeakMap?instance.sourceHints:undefined,
      environmentId: `code-project:${project.id}`, name: project.name,
      colliders: instance.colliders, navigationRoot: instance.navigationRoot, staticMeshes:instance.staticMeshes, portals:instance.portals,trafficPassages:instance.trafficPassages, autoTrafficPassages:instance.autoTrafficPassages,
      walkableMesh:instance.walkableMesh, onFixedStep:instance.onFixedStep?.bind(instance), autoStart: false, extensionCodecs, assetBaseUrl, assetModule });
    const nativePhysics=project.runtime?await restoreRuntimeState(session.world,project.runtime,{deferNativePhysics:true}):null;
    await instance.setup?.({ scene: session.scene, world: session.world, signal: controller.signal, onDispose });
    if (instance.sourceHints instanceof WeakMap && project.source.startsWith('// AgentScape adapter for ')) {
      instance.scene.traverse(object=>{
        const hint=instance.sourceHints.get(object);
        if(hint && /^[a-zA-Z_]\w{0,55}$/.test(hint.variable))
          session.scene.native.editables.register({id:'source_'+hint.variable,label:hint.variable,object});
      });
    }
    if (project.state !== undefined) await instance.restore?.(projectJson(project.state));
    if (project.machines) session.world.projectCapabilities.restoreStateMachines(project.machines);
    if (project.edits) session.scene.restoreNativeEdits(project.edits);
    let nativeRestore=null;
    if(nativePhysics){
      const compatible=Boolean(project.runtime.nativeSourceHash&&project.runtime.nativeSourceHash!==await sourceDigest(project));
      const prepared=prepareNativePhysics(session.world,nativePhysics,session.world.serializer.serialize(session.world).objects,{compatible});
      nativeRestore=applyNativePhysics(session.world,prepared);
    }
    const semanticRestore=project.semanticReviews?
      session.scene.native.semantics.restore(project.semanticReviews,await sourceDigest(project)):null;
    const baseFrame = session.scene.frame;
    // Redraw without advancing animation, physics or lastTime.
    const renderCurrent = (timestamp=lastTime??0,dt=0) => {
      if(closed)throw fail('SCENE_CLOSED');
      if(instance.render)instance.render({timestamp,dt});
      else instance.renderer.render(instance.scene,instance.camera);
    };
    const faultFrame = error => {
      if (!session.world.faultCode) {
        session.world.quarantine('PROJECT_FRAME_FAILED');
        session.world.revision++;
        session.world.events.emit('project.frame.failed', { message: error.message }, {isolateListeners:true});
      }
    };
    const advance=(timestamp,dt,manual=false)=>{
      lastTime=timestamp;
      instance.update?.({timestamp,dt});
      if(manual){
        const result=session.scene.step();
        if(result?.skipped)throw fail('PROJECT_STEP_SKIPPED');
      }else baseFrame(timestamp);
      elapsedSeconds+=dt;frames++;
    };
    const frame = (timestamp, render = true) => {
      session.scene.getRevision(); // Stop project frames when an unresponsive action quarantines this runtime.
      if (closed) throw fail('SCENE_CLOSED');
      if(!Number.isFinite(timestamp))throw fail('PROJECT_FRAME_TIME_INVALID');
      if(session.world.writesFrozen||capturing||paused){lastWallTime=null;return;}
      const dt=lastWallTime===null?0:Math.max(0,(timestamp-lastWallTime)/1000);
      lastWallTime=timestamp;
      const logicalTime=lastTime===null?timestamp:lastTime+dt*1000;
      try {
        advance(logicalTime,dt);
        if(render)renderCurrent(logicalTime,dt);
      } catch(error) { faultFrame(error); throw error; }
    };
    const playbackStatus=()=>({
      paused,elapsedSeconds,frames,
      simulation:{running:session.world.simulation.running,tick:session.world.simulation.tick,
        time:session.world.simulation.time,fixedDt:session.world.simulation.fixedDt}
    });
    const playback={
      status:playbackStatus,
      async control({command='status',steps=1}={}){
        if(closed)throw fail('SCENE_CLOSED');
        if(command!=='status' && session.world.faultCode)throw fail('PROJECT_RUNTIME_QUARANTINED');
        if(command==='status')return playbackStatus();
        if(capturing)throw fail('PROJECT_BUSY');
        if(!['pause','resume','step'].includes(command)||!Number.isSafeInteger(steps)||steps<1||steps>120)
          throw fail('PROJECT_PLAYBACK_INVALID');
        // Resume must remain possible even if an external UI has started a job
        // while paused. Pause/step require idle Scene state.
        if(command==='resume'){
          if(paused){
            paused=false;lastWallTime=null;
            if(wasSimulationRunning)session.world.simulation.play();
          }
          return playbackStatus();
        }
        return session.scene.captureProjectState(()=>{
          if(command==='pause'){
            if(!paused){
              wasSimulationRunning=session.world.simulation.running;
              session.world.simulation.pause();
              paused=true;lastWallTime=null;
            }
          }else{
            if(!paused)throw fail('PROJECT_PLAYBACK_PAUSE_REQUIRED');
            const dt=session.world.simulation.fixedDt;
            try {
              for(let i=0;i<steps;i++)advance((lastTime??0)+dt*1000,dt,true);
              renderCurrent();
            } catch(error) { faultFrame(error); throw error; }
          }
          return playbackStatus();
        });
      }
    };
    const tick = timestamp => {
      if (closed) return;
      try { frame(timestamp,shouldRender()); frameId = requestAnimationFrame(tick); }
      catch (error) { faultFrame(error); }
    };
    const save = ({retainFreeze} = {}) => session.scene.captureProjectState(async () => {
      if (closed) throw fail('SCENE_CLOSED');
      let thaw = session.world.freezeWrites();
      capturing = true;
      try {
        const revision=session.scene.getRevision();
        const state = instance.serialize == null ? project.state : (await instance.serialize()) ?? null;
        const savedState = state === undefined ? {} : { state: projectJson(state) };
        const machines = session.world.projectCapabilities.exportStateMachines();
        const runtime = await exportRuntimeState(session.world, { name: project.name });
        const reviews=session.scene.native.semantics.snapshot();
        const sourceHash=reviews.entries.length||runtime.snapshot.nativePhysics?await sourceDigest(project):null;
        if(runtime.snapshot.nativePhysics)runtime.nativeSourceHash=sourceHash;
        const edits = session.scene.exportNativeEdits();
        const payload = { schema: project.schema, schemaVersion: 1, id: project.id, name: project.name,
          source: project.source, ...(project.entry ? { entry:project.entry, files:project.files || {} } : {}),
          resources: project.resources, ...savedState, ...(machines ? {machines} : {}), runtime,
          ...(reviews.entries.length?{semanticReviews:{version:1,sourceHash,entries:reviews.entries}}:{}),
          ...(edits ? {edits} : {}) };
        const value = { ...payload, integrity: await digest(payload) };
        checkCodeProjectSize(value,maxBytes);
        if(session.scene.getRevision()!==revision)throw fail('SCENE_REVISION_CHANGED');
        if (retainFreeze) { retainFreeze(thaw); thaw = null; }
        return { schema: 'agentscape.scene-result', schemaVersion: 1, operation: 'save', status: 'succeeded', revision,
          verification: { status: 'not-requested', evidence: null }, diagnostics: reviews.skipped.map(item=>({code:'SEMANTIC_REVIEW_SKIPPED',...item})), value };
      } finally { thaw?.(); capturing = false; lastWallTime=null; }
    });
    const close = () => {
      if (closed) return;
      session.close(); // Reject while a Scene job is still running.
      closed = true; controller.abort(); if (frameId != null) cancelAnimationFrame(frameId);
      try { instance.dispose?.(); } finally { release(); }
    };
    Object.assign(session.scene, { frame, save, close,
      capabilities: Object.freeze({ ...session.scene.capabilities, codeProject: true, nativeProjectSave: true }) });
    if (mount) container.appendChild(mount);
    if (autoStart && typeof requestAnimationFrame === 'function') frameId = requestAnimationFrame(tick);
    return { ...session, frame, renderCurrent, playback, save, close, nativeRestore, semanticRestore };
  } catch (error) {
    controller.abort();
    for (const dispose of [() => session?.close(), () => instance?.dispose?.(), release]) {
      try { dispose(); } catch (cleanupError) { console.error('PROJECT_CLEANUP_FAILED',cleanupError); }
    }
    throw error;
  }
}
