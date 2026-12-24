import {ActionBudget} from './ActionBudget.js';
import {createHash} from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setImmediate as yieldLoop } from 'node:timers/promises';
import { createSession } from '../../application/createSession.js';
import { AgentTools } from '../../application/AgentTools.js';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { assetManifests } from '../../modules/asset/registry/manifests/index.js';
import { createWoodlandWorkshop } from '../../modules/world/content/woodlandWorkshop.js';
import { getBenchmarkLayout } from '../../application/tasks/BenchmarkLayouts.js';
import { WorldBuilder } from '../../modules/world/build/WorldBuilder.js';
import { createCodeExecutor } from './CodeExecutor.js';
import { installHeadlessAssetIO } from './HeadlessAssetIO.js';
import { createHeadlessGLTFLoader } from './HeadlessGLTFLoader.js';
export const authoringSkills = ['runAuthoringCode','listAuthoringNodes','prepareAuthoringAsset','promoteAuthoringNode','updateAuthoringEntity','verifyAuthoringEntity'];
export const allowedSkills = ['spawnAsset','moveObject','approachAndInteract','approachAndPickup','approachAndPlace','navigateTo','replaceAsset'];
export function criteriaForLayout(layout = 'a') {
 const refs = getBenchmarkLayout(layout).refs;
 return [
  {id:'valid',kind:'world-valid'},
  {id:'open',kind:'interaction-verified',targetId:refs.cabinetId,capability:'OPEN'},
  {id:'pickup',kind:'interaction-verified',targetId:refs.cupId,capability:'PICKUP'},
  {id:'place',kind:'interaction-verified',targetId:refs.tableId,capability:'PLACE'},
  {id:'support',kind:'relation-exists',subject:refs.cupId,predicate:'ON',object:refs.tableId,surfaceId:'top'},
  {id:'unresolved',kind:'no-unresolved'}
 ];
}
export const criteria = criteriaForLayout('a');
export class HeadlessWorldHost {
 static async create(options = {}) {
  installHeadlessAssetIO();
  const manifests=structuredClone(assetManifests);
  const bytes=await readFile(new URL('../../public/assets/cabinet.glb',import.meta.url));
  manifests.cabinet.source={kind:'glb',url:`data:model/gltf-binary;base64,${bytes.toString('base64')}`};
  // Headless hosts never render: the agent keeps the procedural builtin
  // placeholder because its GLB atlas cannot be decoded without a DOM.
  // Physics, navigation and interaction semantics are identical.
  manifests.agent.source={kind:'builtin'};
  // Start with trusted template assets; later assets are compiled within this session.
  const local=Object.fromEntries(['agent','cabinet','cup','table'].map(id=>[id,manifests[id]]));
  const executor=options.executorFactory ? options.executorFactory() : createCodeExecutor({...options.codeExecution,configPath:options.sandboxConfig ?? options.codeExecution?.configPath});
  const session=createSession(null,{codeExecutor:executor,codeGLTFLoader:createHeadlessGLTFLoader(),authoringOptions:{executeCode:request=>executor.execute(request)},assetModule:createAssetModule({manifests:local,compiledStore:options.repository?.compiledStore(options.owner),manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()}),environmentFactory:createWoodlandWorkshop});
  const {world}=session;
  const layout=getBenchmarkLayout(options.layout ?? 'a');
  const host=new HeadlessWorldHost(world,{...options,session,executor,layout});
  host.templateAssets=new Map([['cabinet',{sha256:createHash('sha256').update(bytes).digest('hex'),manifest:structuredClone(local.cabinet)}]]);
  try { if(options.repository&&options.assetIds?.length)await options.repository.attach(options.owner,world.assetModule,options.assetIds);await world.init(); await host.prepare(); return host; }
  catch(error) { host.close(); throw error; }
 }
 constructor(world,{maxSteps=12000,timeoutMs=30000,maxObjects=64,session,executor,renewableActions=false,unlimitedActions=false,layout='a'}={}) {
  this.world=world; this.maxSteps=maxSteps; this.timeoutMs=timeoutMs; this.maxObjects=maxObjects;
  this.session=session; this.executor=executor;
  this.layout=getBenchmarkLayout(layout ?? 'a');
  this.actorId=this.layout.refs.actorId;
  this.defaultCriteria=criteriaForLayout(this.layout);
  this.authoringSources=[];
  world.policy.profiles.set('remote',new Set(['world.read','world.write','spatial.read','physics.read','asset.read','asset.write']));
  this.budget=new ActionBudget({renewable:renewableActions,unlimited:unlimitedActions});
  this.shutdown=new AbortController();
  this.unresolved=new Map();
  world.lastTaskObservation={unresolvedMutations:[]};
  this.tools=new AgentTools(world,{scene:session.scene,profile:'remote',actor:this.actorId,source:'remote-mcp'});
 }
 async prepare() {
  const { refs, poses, occluders = [] } = this.layout;
  const ir={schema:'agentscape.world-ir',schemaVersion:1,revision:{id:'remote-task-r1',reason:'trusted offline template'},provenance:{source:'remote-mcp',createdBy:'AgentScape',evidenceRefs:[]},intent:{name:'Remote Task Arena',description:'Open cabinet, pick up cup, place on table'},policy:{generation:{generate:false},physics:{fallbackPolicy:'deny'}},entities:[
   {id:refs.actorId,asset:{assetId:'agent'},transform:{position:[...poses.actor]},capabilityIntent:[],initialState:{}},
   {id:refs.cabinetId,asset:{assetId:'cabinet'},transform:{position:[...poses.cabinet]},capabilityIntent:['OPEN'],initialState:{}},
   {id:refs.cupId,asset:{assetId:'cup'},capabilityIntent:['PICKUP'],initialState:{}},
   {id:refs.tableId,asset:{assetId:'table'},transform:{position:[...poses.table]},capabilityIntent:[],initialState:{}},
   ...occluders.map(item=>({id:item.id,asset:{assetId:item.assetId},transform:{position:[...item.position]},capabilityIntent:[],initialState:{}}))
  ],spatial:{relations:[{subject:refs.cupId,predicate:'INSIDE',object:refs.cabinetId,receptacleId:'interior'}],constraints:[]},interactions:[],rules:[],acceptance:[]};
  const result=await new WorldBuilder(this.world).run(ir);
  if(result.pipeline.state.reports.worldAdmission.status==='rejected') throw new Error('TEMPLATE_REJECTED');
 }
 // Keep resources alive until the last asynchronous writer has unwound.
 track(work) {
  this.writers ??= new Set();
  this.writers.add(work);
  const finish=()=>{
   this.writers.delete(work);
   if(this.closed && !this.writers.size) this.disposeResources();
  };
  work.then(finish,finish);
  return work;
 }
 isolate() {
  if(!this.closed) {
   this.world.quarantine('SESSION_RETIRED');
   this.close();
   // Pending route/action promises can settle after isolation. The world is
   // retired and rejects writes, so release the stale mutation lease now.
   if(this.world.mutationOwner)this.world.mutationOwner=null;
  }
 }
 recordOutcome(skill,args,state,reason) {
  const key=JSON.stringify([skill,args]);
  if(state==='verified')this.unresolved.delete(key);
  else {
   if(this.unresolved.size>=256 && !this.unresolved.has(key)){
    this.unresolved.delete(this.unresolved.keys().next().value);
    this.truncatedEvidence=true;
   }
   this.unresolved.set(key,{tool:skill,args,state,...(reason?{reason}:{})});
  }
  // Losing a failure record must never turn no-unresolved into a pass.
  const unresolvedMutations=[...this.unresolved.values()];
  if(this.truncatedEvidence)unresolvedMutations.push({state:'failed',reason:'UNRESOLVED_HISTORY_TRUNCATED'});
  this.world.lastTaskObservation={unresolvedMutations};
 }
 get actionBudget() { return this.budget.snapshot(); }
 async execute(skill,args,signal) {
  if(this.closed) throw new Error('HOST_CLOSED');
  if(signal?.aborted)throw new Error('ACTION_CANCELLED');
  if(![...allowedSkills,...authoringSkills].includes(skill)) throw new Error('SKILL_FORBIDDEN');
  await this.budget.acquire(signal?AbortSignal.any([signal,this.shutdown.signal]):this.shutdown.signal);
  if(this.closed)throw new Error('HOST_CLOSED');
  if(signal?.aborted)throw new Error('ACTION_CANCELLED');
  if(['spawnAsset','promoteAuthoringNode'].includes(skill) && this.world.store.list().length>=this.maxObjects) throw new Error('OBJECT_LIMIT');
  if(['prepareAuthoringAsset','promoteAuthoringNode','updateAuthoringEntity'].includes(skill) && this.world.assetModule.registry.size>=32) throw new Error('ASSET_LIMIT');
  if (skill==='runAuthoringCode' && this.authoringSources.reduce((n,s)=>n+s.code.length,0)+args.code.length>262144) throw new Error('AUTHORING_SOURCE_LIMIT');
  const start=performance.now();
  const authoring=authoringSkills.includes(skill);
  const pump=!authoring && skill!=='replaceAsset';
  let done=false,result,error;
  const work=this.tools.call(skill,args);
  this.track(work).then(v=>{done=true;result=v;},e=>{done=true;error=e;});
  let steps=0;
  let termination=null,cleanupSteps=0;
  while(!done) {
   if(signal?.aborted || (pump && steps>=this.maxSteps) || performance.now()-start>this.timeoutMs) termination ||= signal?.aborted?'ACTION_CANCELLED':'ACTION_TIMEOUT';
   if(termination) {
    this.world.interactions.cancelPending('REMOTE_CANCELLED'); this.world.locomotion.cancelAll('REMOTE_CANCELLED');
    this.release(()=>this.executor?.close());
    if(++cleanupSteps>240) { this.isolate(); break; }
   }
   if(!pump){ await new Promise(resolve=>setTimeout(resolve,2)); continue; }
   this.world.simulation.step(); steps++;
   if(steps%12===0) await yieldLoop(); else await Promise.resolve();
  }
  if(termination) {
   this.recordOutcome(skill,args,'failed',termination);
   throw new Error(termination);
  }
  if(authoring){
   if(error) throw error;
   if(skill==='runAuthoringCode' && result.status==='authoring-code-applied') this.authoringSources.push({code:args.code,label:args.label,revision:result.revision});
   return {state:this.tools.executionPolicy(skill,result).outcome.state,result,tick:this.world.simulation.tick};
  }
  const outcome=error?{state:'failed'}:this.tools.executionPolicy(skill,result).outcome;
  this.recordOutcome(skill,args,outcome.state);
  if(error) throw error;
  return {state:outcome.state,result,steps,tick:this.world.simulation.tick};
 }
 observe(offset=0,limit=25) {
  // Preserve the scene lifecycle check and graph refresh (even for an empty page)
  // before enumerating IDs; project readouts and full scene state aren't part of this contract.
  this.scene.getRevision();
  const world=this.world;
  world.sceneGraph.update();
  const {entries,nextOffset}=world.store.page({offset,limit}),ids=entries.map(([id])=>id),total=world.store.size;
  return {environmentId:world.environment.id,tick:world.simulation.tick,objects:ids.map(id=>world.queries.getObjectInfo(id)),
    agent:world.observation.actor(this.actorId),relations:world.observation.relations(ids,{limit:100}),total,nextOffset};
 }
 inspect(id) { if(!this.world.queries.hasObject(id)) throw new Error('OBJECT_NOT_FOUND'); return {object:this.world.queries.getObjectInfo(id),articulation:this.world.observation.articulation(id),relations:this.world.observation.relations([id],{limit:100})}; }
 async verify(checks=this.defaultCriteria) {
  const evidence=await this.tools.call('evaluateWorldAcceptance',{criteria:checks});
  const carry=this.world.queries.carryStatus(this.actorId);
  return {state:evidence.status==='world-accepted' && (checks!==this.defaultCriteria || carry.status==='empty')?'verified':'unverified',evidence,carry};
 }
 close() {
  if(this.closed)return;
  this.closed=true;
  this.shutdown.abort();
  this.release(()=>this.executor?.close());
  if(!this.writers?.size) this.disposeResources();
 }
 disposeResources() {
  if(this.disposed)return;
  this.disposed=true;
  this.release(()=>this.session?.promotion?.dispose());
  this.release(()=>this.session?.authoring?.dispose());
  this.release(()=>this.world.dispose());
 }
 release(fn) { try{fn();}catch(error){(this.disposalErrors??=[]).push(error);} }
 get scene() { if(this.closed) throw new Error('HOST_CLOSED'); return this.session.scene; }
 startSceneInteraction(input,options) {
  const job=this.scene.interact(input,options);
  this.pumpSceneJob(job.id).catch(()=>this.close());
  return job;
 }
 async pumpSceneJob(id) {
  const start=performance.now(); let steps=0,cleanup=0;
  while(!this.closed && this.scene.getJob(id).status==='running') {
   if(steps>=this.maxSteps || performance.now()-start>this.timeoutMs) {
    this.scene.cancelJob(id);
    if(++cleanup>240) { this.close(); return; }
   }
   this.scene.step(); steps++;
   if(steps%12===0) await yieldLoop(); else await Promise.resolve();
  }
 }
}
