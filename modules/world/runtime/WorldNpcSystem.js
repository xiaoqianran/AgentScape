import {z} from 'zod';
import {NpcDecisionScheduler} from './NpcDecisionScheduler.js';
import {NpcReplayJournal} from './NpcReplayJournal.js';
import {advanceResourceWait,exclusiveWaitCycles,resourceFailure,RESOURCE_WAIT_LIMIT} from './NpcResourceWait.js';
import {npcRepairProposalSchema,npcRepairHistorySchema,validRepairHistory,captureNpcRepairContext,prepareNpcRepair,selectNpcRepair,planLocalNpcRepair,MAX_NPC_REPAIRS,AUTO_RECOVERY_INTERVAL,AUTO_RECOVERY_NAV_LIMIT} from './NpcRepair.js';
import {captureNpcPlanCatalog,npcPlanGoalSchema,validateNpcPlanReferences} from './NpcPlanCatalog.js';
import {NpcTeamCoordinator,teamGoalSchema,teamProgressSchema,validTeamProgress,teamMembers,teamTargets,initTeam,teamView} from './NpcTeamCoordinator.js';
import {resolveMissionActuation,verifyMissionActuation} from './NpcMissionActuation.js';
import {validCarryGoal,heldIdentity,carryEvidence,verifyCarryOperation,sourceSupportEvidence} from './NpcMissionCarry.js';

import {npcIdSchema as id,npcPositionSchema as vec3,missionGoalSchema,missionProgressSchema,initMission,missionTargets,missionGoalTargets,
  missionView,validMissionProgress,readyMissionGoals,chooseDestination,completeVisit,failMissionAttempt} from './NpcMission.js';
const ticks=z.number().int().min(0).max(3600);
export const MAX_SURVEY_MEMORY_TICKS=216000;
const memoryAge=z.number().int().min(0).max(MAX_SURVEY_MEMORY_TICKS);
const uniqueIds=values=>new Set(values).size===values.length;
const surveyTargets=z.array(id).min(1).max(32).refine(uniqueIds,'Duplicate survey target');
const goalTargets=goal=>goal.kind==='team'?teamTargets(goal):goal.kind==='mission'?missionTargets(goal):goal.kind==='survey'?goal.targetIds:goal.kind==='patrol'?[]:[goal.targetId];
const goal=z.discriminatedUnion('kind',[
  missionGoalSchema,
  teamGoalSchema,
  z.object({kind:z.literal('patrol'),waypoints:z.array(vec3).min(1).max(32),dwellTicks:ticks.default(60)}).strict(),
  z.object({kind:z.literal('watch'),targetId:id}).strict(),
  z.object({kind:z.literal('survey'),targetIds:surveyTargets}).strict(),
  z.object({kind:z.literal('follow'),targetId:id,distance:z.number().min(1).max(10).default(2)}).strict()
]);
const scheduling=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('priority'),tier:z.enum(['foreground','normal','background'])}).strict(),
  z.object({kind:z.literal('distance'),focusId:id,nearDistance:z.number().finite().min(0).max(10000),
    farDistance:z.number().finite().positive().max(10000)}).strict()
]).refine(value=>value.kind!=='distance'||value.nearDistance<value.farDistance,'Invalid NPC distance thresholds');
export const npcConfigSchema=z.object({
  goal,scheduling:scheduling.optional(),autoRepair:z.literal('local').optional(),enabled:z.boolean().default(true),intervalTicks:z.number().int().min(6).max(600).default(30),
  memoryTicks:z.number().int().min(1).max(MAX_SURVEY_MEMORY_TICKS).default(300),speed:z.number().positive().max(4).default(1.6),
  radius:z.number().min(.25).max(50).default(12),
  horizontalFov:z.number().min(1).max(360).optional(),verticalFov:z.number().min(1).max(180).optional()
}).strict().refine(c=>c.goal.kind==='survey'||c.memoryTicks<=3600,'Only survey supports extended memory')
  .refine(c=>c.goal.kind!=='team'||c.scheduling?.kind!=='distance','Team scheduling requires fixed priority or default fairness')
  .refine(c=>!c.autoRepair||['mission','team'].includes(c.goal.kind),'Local recovery requires a mission or team');
export const npcStateSchema=z.object({
  config:npcConfigSchema,cursor:z.number().int().min(0).max(31),delay:ticks,
  memory:z.object({position:vec3,ageTicks:ticks}).strict().nullable(),
  missionProgress:missionProgressSchema.optional(),
  teamProgress:teamProgressSchema.optional(),
  repairHistory:npcRepairHistorySchema.optional(),
  autoRecovery:z.object({status:z.enum(['waiting-navigation','review-required']),repairCount:z.number().int().min(0).max(MAX_NPC_REPAIRS),
    waitTicks:z.number().int().min(0).max(AUTO_RECOVERY_NAV_LIMIT),reason:z.string().min(1).max(128)}).strict().optional(),
  memories:z.array(z.object({targetId:id,position:vec3,ageTicks:memoryAge}).strict()).max(32).optional(),
  outcome:z.enum(['idle','arrived','unreachable','blocked','cancelled','error','observed','not-visible','holding'])
}).strict().refine(s=>{
  const {goal,memoryTicks}=s.config;
  const count=goal.kind==='patrol'?goal.waypoints.length:goal.kind==='survey'?goal.targetIds.length:1;
  if(s.cursor>=count||!validRepairHistory(s))return false;
  if(s.autoRecovery&&(!s.config.autoRepair||s.autoRecovery.repairCount!==(s.repairHistory?.length??0)))return false;
  if(s.autoRecovery){
    if(goal.kind==='mission'&&(!validMissionProgress(goal,s.missionProgress)||missionView(goal,s.missionProgress).status!=='failed'))return false;
    if(goal.kind==='team'&&(!validTeamProgress(goal,s.teamProgress)||teamView(goal,s.teamProgress).status!=='failed'))return false;
  }
  if(goal.kind==='team')return s.memory===null&&s.memories===undefined&&s.missionProgress===undefined&&validTeamProgress(goal,s.teamProgress);
  if(s.teamProgress!==undefined)return false;
  if(goal.kind==='mission')return s.memory===null&&s.memories===undefined&&validMissionProgress(goal,s.missionProgress);
  if(s.missionProgress!==undefined)return false;
  if(goal.kind==='survey')return s.memory===null&&Array.isArray(s.memories)&&
    uniqueIds(s.memories.map(m=>m.targetId))&&s.memories.every(m=>goal.targetIds.includes(m.targetId)&&m.ageTicks<memoryTicks);
  return s.memories===undefined&&(!s.memory||(goal.kind!=='patrol'&&s.memory.ageTicks<memoryTicks));
},'Invalid NPC progress');
export const npcCommandSchema=z.discriminatedUnion('operation',[
  z.object({operation:z.literal('status')}).strict(),
  z.object({operation:z.literal('replay'),action:z.enum(['start','stop','read'])}).strict(),
  z.object({operation:z.literal('set-auto-repair'),actorId:id,enabled:z.boolean()}).strict(),
  z.object({operation:z.literal('catalog'),actorId:id}).strict(),
  z.object({operation:z.literal('repair-context'),actorId:id}).strict(),
  z.object({operation:z.literal('preview-repair'),actorId:id,proposal:npcRepairProposalSchema}).strict(),
  z.object({operation:z.literal('apply-repair'),actorId:id,proposal:npcRepairProposalSchema}).strict(),
  z.object({operation:z.literal('preview'),actorId:id,config:npcConfigSchema.refine(c=>npcPlanGoalSchema.safeParse(c.goal).success,'Expected mission or team plan')}).strict(),
  z.object({operation:z.literal('apply-plan'),actorId:id,config:npcConfigSchema.refine(c=>npcPlanGoalSchema.safeParse(c.goal).success,'Expected mission or team plan'),allowReplace:z.boolean().default(false)}).strict(),
  z.object({operation:z.literal('set'),actorId:id,config:npcConfigSchema}).strict(),
  z.object({operation:z.literal('remove'),actorId:id}).strict(),
  z.object({operation:z.literal('step'),steps:z.number().int().min(1).max(600)}).strict()
]);

const MAX_DECISIONS_PER_TICK=4;
const MAX_IN_FLIGHT=8;
const ROUTE_DEADLINE_TICKS=3600;
const fail=code=>Object.assign(new Error(code),{code});
const outcomes=new Set(['arrived','unreachable','blocked','cancelled']);
const isAgent=record=>record?.manifest?.type==='agent'&&record.manifest.actions?.includes('navigate');

/**
 * Declarative NPC policies. Durable progress lives on managed actor records;
 * promises and ownership tokens belong exclusively to this Runtime.
 * Only SimulationSession ticks run decisions; only LocomotionSystem moves bodies.
 */
export class WorldNpcSystem {
  constructor(world){this.world=world;this.pending=new Map();this.configured=new Map();this.ordered=null;this.scheduler=new NpcDecisionScheduler();this.teams=new NpcTeamCoordinator(this);this.autoCooldown=0;this.autoBuild=null;this.replay=new NpcReplayJournal();}
  actor(actorId){
    const record=this.world.store.has(actorId)?this.world.store.get(actorId):null;
    if(!isAgent(record))throw fail('NPC_ACTOR_NOT_NAVIGABLE');
    return record;
  }
  command(input){
    const args=npcCommandSchema.parse(input);
    if(args.operation==='status')return this.status();
    if(args.operation==='replay'){
      if(args.action==='start')return this.replay.start(this.world.simulation.tick,this.replayActors());
      if(args.action==='stop'){
        if(this.replay.recording)this.replay.capture(this.world.simulation.tick,this.replayActors());
        this.replay.stop();
      }
      return this.replay.read();
    }
    if(args.operation==='catalog')return captureNpcPlanCatalog(this,args.actorId);
    if(args.operation==='repair-context')return captureNpcRepairContext(this,args.actorId);
    if(args.operation==='preview-repair'||args.operation==='apply-repair')return this.repair(args);
    if(args.operation==='preview'){
      const catalog=captureNpcPlanCatalog(this,args.actorId);
      validateNpcPlanReferences(args.config.goal,catalog);
      this.validateConfig(args.actorId,args.config);
      return {actorId:args.actorId,config:args.config,valid:true,scope:'admission-only',
        replacesPolicy:Boolean(this.stateFor(args.actorId,this.actor(args.actorId))),catalogTruncated:catalog.truncated};
    }
    if(args.operation==='step')throw fail('NPC_STEP_REQUIRES_SCENE');
    this.world.assertWritable();
    const record=this.actor(args.actorId);
    if(args.operation==='set-auto-repair'){
      const state=record.npc;
      if(!state||!['mission','team'].includes(state.config.goal.kind))throw fail('NPC_REPAIR_NO_FAILED_PLAN');
      if(args.enabled&&state.config.autoRepair!=='local'){
        state.config.autoRepair='local';if(this.autoBuild?.settled)this.autoBuild=null;
      }
      else if(!args.enabled){delete state.config.autoRepair;delete state.autoRecovery;}
      return this.status();
    }
    if(args.operation==='set'||args.operation==='apply-plan'){
      if(args.operation==='apply-plan'){
        if(this.stateFor(args.actorId,record)&&!args.allowReplace)throw fail('NPC_PLAN_REPLACEMENT_CONFIRMATION_REQUIRED');
        validateNpcPlanReferences(args.config.goal,captureNpcPlanCatalog(this,args.actorId));
      }
      const {goal}=args.config;
      this.validateConfig(args.actorId,args.config);
      this.teams.detachLeader(args.actorId);
      this.teams.retire(args.actorId);
      this.stop(args.actorId,'NPC_RECONFIGURED');
      record.npc={config:args.config,cursor:0,delay:0,memory:null,outcome:'idle',...(goal.kind==='survey'?{memories:[]}:{}),...(goal.kind==='mission'?{missionProgress:initMission(goal)}:{}),...(goal.kind==='team'?{teamProgress:initTeam(goal)}:{})};
      this.configured.set(args.actorId,record);this.ordered=null;
    }else{
      this.teams.detachLeader(args.actorId);this.teams.retire(args.actorId);
      this.stop(args.actorId,'NPC_REMOVED');
      delete record.npc;
      this.configured.delete(args.actorId);this.ordered=null;
    }
    return this.status();
  }
  async repair(args){
    const apply=args.operation==='apply-repair';
    if(apply)this.world.assertWritable();
    const prepared=await prepareNpcRepair(this,args.actorId,args.proposal);
    const state=npcStateSchema.parse(prepared.state);
    if(!apply)return {actorId:args.actorId,valid:true,scope:'repair-admission-only',
      goal:state.config.goal,history:prepared.history};
    this.world.assertWritable();
    if(!this.world.store.has(args.actorId)||this.world.store.get(args.actorId)!==prepared.record||
      prepared.record.npc!==prepared.previousState)throw fail('NPC_REPAIR_STALE');
    prepared.record.npc=state;
    return this.status();
  }
  validateConfig(actorId,config){
      const {goal}=config;
      if(goalTargets(goal).some(targetId=>targetId===actorId||!this.world.store.has(targetId)))throw fail('NPC_TARGET_INVALID');
      this.validateFocus(actorId,config,{requirePresent:true});
      if(goal.kind==='mission')this.validateMission(goal);
      if(goal.kind==='team'){
        if(teamMembers(goal).includes(actorId))throw fail('NPC_TEAM_COORDINATOR_IS_MEMBER');
        for(const task of goal.tasks){
          this.validateMission(task.mission);
          for(const id of task.candidates){
            const candidate=this.actor(id);
            if(candidate.npc||missionTargets(task.mission).includes(id))throw fail('NPC_TEAM_MEMBER_INVALID');
            if(task.mission.goals.some(g=>g.kind==='pickup'||g.kind==='place'||g.carrying)&&!candidate.manifest.embodiment?.holdAnchor)
              throw fail('NPC_TEAM_MEMBER_CAPABILITY');
          }
        }
      }
  }
  validateMission(goal){
    for(const item of goal.goals){
      if(item.kind==='actuate'&&!resolveMissionActuation(this.world,item))throw fail('NPC_ACTION_UNSUPPORTED');
      if((item.kind==='pickup'||item.kind==='place'||item.carrying)&&!validCarryGoal(this.world,item))throw fail('NPC_ACTION_UNSUPPORTED');
    }
  }
  stateFor(actorId,record){return this.teams.worker(actorId)?.state??record.npc;}
  entries(){
    return this.ordered??=[...this.configured,...[...this.teams.workers].map(([id,w])=>[id,w.record])].sort(([a],[b])=>a.localeCompare(b));
  }
  restore(actorId,state){
    const record=this.actor(actorId);
    const parsed=npcStateSchema.parse(state);
    if(parsed.config.goal.kind==='mission'&&parsed.repairHistory?.some(h=>h.workerId!==actorId))throw fail('NPC_REPAIR_INVALID_HISTORY');
    if(goalTargets(parsed.config.goal).includes(actorId))throw fail('NPC_TARGET_INVALID');
    if(parsed.config.goal.kind==='team'&&teamMembers(parsed.config.goal).includes(actorId))throw fail('NPC_TEAM_COORDINATOR_IS_MEMBER');
    this.validateFocus(actorId,parsed.config);
    record.npc=parsed;
    this.configured.set(actorId,record);this.ordered=null;
  }
  forget(actorId){
    this.teams.forget(actorId);
    this.stop(actorId,'OBJECT_REMOVED');this.configured.delete(actorId);this.ordered=null;
    // An explicit deletion invalidates the remembered identity, even when
    // another entity will later reuse the same ID.
    for(const [id,record] of this.configured){
      const state=record.npc,{goal}=state.config;
      if(goal.kind==='team'||!goalTargets(goal).includes(actorId))continue;
      if(goal.kind==='mission'){
        for(let i=0;i<goal.goals.length;i++){
          const g=goal.goals[i],p=state.missionProgress[i];
          if(missionGoalTargets(g).includes(actorId)&&!p.evidence){p.lastFailure='target-removed';delete p.resourceWait;}
        }
        const pending=this.pending.get(id);
        if(pending?.mission&&missionGoalTargets(pending.mission.goal).includes(actorId))this.stop(id,'NPC_TARGET_REMOVED');
      }else if(goal.kind==='survey')state.memories=state.memories.filter(m=>m.targetId!==actorId);
      else{
        state.memory=null;this.stop(id,'NPC_TARGET_REMOVED');
        state.outcome='not-visible';state.delay=0;
      }
    }
  }
  validateFocus(actorId,config,{requirePresent=false}={}){
    const schedule=config.scheduling;
    if(schedule?.kind==='distance'&&(schedule.focusId===actorId||(requirePresent&&!this.world.store.has(schedule.focusId))))
      throw fail('NPC_FOCUS_INVALID');
  }
  effectiveTier(actorId,record,positions){
    const schedule=this.stateFor(actorId,record).config.scheduling;
    if(!schedule)return 'normal';
    if(schedule.kind==='priority')return schedule.tier;
    const position=id=>{
      if(!positions.has(id)){
        const store=this.world.store;
        const value=store.has(id)&&store.get(id).active!==false?this.world.physics?.getPosition?.(id):null;
        positions.set(id,Array.isArray(value)&&value.length===3&&value.every(Number.isFinite)?value:null);
      }
      return positions.get(id);
    };
    // Only explicit world scheduling anchors are read here; the NPC's
    // target evidence still comes exclusively from observeTarget/canSee.
    const a=position(actorId),b=position(schedule.focusId);
    if(!a||!b)return 'normal';
    const distance=Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
    if(!Number.isFinite(distance))return 'normal';
    return distance<=schedule.nearDistance?'foreground':distance<=schedule.farDistance?'normal':'background';
  }
  status(){
    const positions=new Map();
    return {tickRate:60,maxDecisionsPerTick:MAX_DECISIONS_PER_TICK,maxInFlight:MAX_IN_FLIGHT,
      actors:this.entries().map(([actorId,r])=>{
        const state=this.stateFor(actorId,r),worker=this.teams.worker(actorId);
        return {actorId,active:r.active!==false,...structuredClone(state),
          ...(state.config.goal.kind==='mission'?{mission:structuredClone(missionView(state.config.goal,state.missionProgress))}:{}),
          ...(state.config.goal.kind==='team'?{team:structuredClone(teamView(state.config.goal,state.teamProgress))}:{}),
          ...(worker?{teamAssignment:{leaderId:worker.leaderId,taskId:worker.taskId}}:{}),
          effectiveTier:this.effectiveTier(actorId,r,positions),inFlight:this.pending.has(actorId)};
      })};
  }
  stop(actorId,reason){
    const action=this.pending.get(actorId);
    if(!action)return;
    this.pending.delete(actorId);
    action.controller.abort();
    try{
      action.locomotion.cancelOwned(actorId,action,reason);
      if(action.mission?.goal.kind==='actuate')this.world.interactions?.cancelOwnedArticulation?.(action.effect.targetId,action.effect.partName,action,reason);
    }finally{action.reservation?.release();}
  }
  clear(){
    this.replay.stop('world-boundary');
    this.teams.clear();
    for(const actorId of [...this.pending.keys()])this.stop(actorId,'NPC_WORLD_CHANGED');
    this.scheduler.reset();this.autoBuild=null;this.autoCooldown=0;
  }
  reset(){this.replay.stop('world-boundary');this.autoBuild=null;this.autoCooldown=0;this.teams.clear();this.configured.clear();this.ordered=null;this.scheduler.reset();}
  reserved(actorId,reservation=null){
    try{this.world.agents.assertAvailable(actorId,reservation);return false;}catch{return true;}
  }
  missionBlocker(actorId,goal){
    const world=this.world,lease=id=>world.agents.blockingLease?.(id);
    const blocked=(reason,resourceId,ownerId)=>({reason,resourceId,...(ownerId&&ownerId!==actorId?{ownerId}:{})});
    const actorLease=lease(actorId);
    if(actorLease||this.reserved(actorId))return blocked('actor-reserved',actorId,actorLease?.actorId);
    if(world.locomotion.isBusy(actorId))return blocked('actor-navigating',actorId);
    if(!['actuate','pickup','place'].includes(goal.kind))return null;
    const objectId=goal.kind==='place'?goal.objectId:goal.kind==='pickup'?goal.targetId:null;
    if(goal.kind==='pickup'&&world.store.has(objectId)){
      const held=world.store.get(objectId).state?.heldBy;
      if(held&&(held.kind!=='agent'||held.id!==actorId)){
        const owner=held.kind==='agent'&&heldIdentity(world,held.id,objectId,world.store.get(objectId))?held.id:undefined;
        return blocked('payload-held',objectId,owner);
      }
    }
    for(const id of [goal.targetId,goal.fromSupport?.targetId,objectId].filter(Boolean)){
      const l=lease(id);
      if(l)return blocked('target-reserved',id,l.actorId);
    }
    if(objectId&&world.interactions?.settleTasks?.has(objectId))return blocked('object-settling',objectId);
    if(goal.kind==='actuate'&&world.interactions?.articulationTasks?.size){
      let effect=null;
      try{effect=resolveMissionActuation(world,goal);}catch{/* Admission will report unsupported. */}
      if(effect&&world.interactions?.articulationTasks?.has(effect.targetId+':'+effect.partName))return blocked('joint-busy',goal.targetId);
    }
    return null;
  }
  // Only charge resource wait when no ready goal can proceed. Capacity and
  // decision scheduling are not resource deadlocks.
  assessMission(actorId,state){
    const mission=state.config.goal,progress=state.missionProgress,ready=readyMissionGoals(mission,progress);
    const open=[],blocked=[];
    for(const selection of ready){
      const blocker=this.missionBlocker(actorId,selection.goal);
      (blocker?blocked:open).push({...selection,blocker});
    }
    const waiting=!open.length?blocked[0]:null;
    // Preserve diagnostic of terminal failures; a new runnable alternative
    // resets any non-terminal continuous resource wait.
    for(const entry of progress)if(!resourceFailure(entry.lastFailure)&&entry!==waiting?.entry)delete entry.resourceWait;
    if(!waiting)return {open};
    waiting.entry.resourceWait=advanceResourceWait(waiting.entry.resourceWait,waiting.blocker);
    const owner=waiting.blocker.ownerId;
    return {open,waiting,owner:owner&&blocked.every(s=>s.blocker.reason==='payload-held'&&s.blocker.ownerId===owner)?owner:null};
  }
  resolveResourceWaits(assessments){
    const edges=new Map();
    for(const [id,a] of assessments)if(a.owner&&assessments.has(a.owner))edges.set(id,a.owner);
    for(const cycle of exclusiveWaitCycles(edges)){
      for(const id of cycle){
        const a=assessments.get(id);
        a.waiting.entry.resourceWait.cycle=cycle;
        a.waiting.entry.lastFailure='resource-deadlock';
      }
    }
    for(const a of assessments.values()){
      const entry=a.waiting?.entry;
      if(entry&&!resourceFailure(entry.lastFailure)&&entry.resourceWait.ticks===RESOURCE_WAIT_LIMIT)entry.lastFailure='resource-timeout';
    }
  }
  /** One world-local planning pass per 30 ticks, default off. A failed
   * automatic pass is latched durably; no model calls or infinite retries. */
  updateAutoRecovery(){
    if(this.autoCooldown>0){this.autoCooldown--;return;}
    const nav=this.world.navigation;
    for(const [actorId,record] of this.configured){
      const state=record.npc,config=state.config;
      if(config.autoRepair!=='local'||!config.enabled||record.active===false||state.autoRecovery?.status==='review-required')continue;
      const goal=config.goal,view=goal.kind==='mission'?missionView(goal,state.missionProgress):teamView(goal,state.teamProgress);
      if(view.status!=='failed')continue;
      const repairCount=state.repairHistory?.length??0;
      const stop=reason=>{
        state.autoRecovery={status:'review-required',repairCount,waitTicks:state.autoRecovery?.waitTicks??0,reason};
      };
      this.autoCooldown=AUTO_RECOVERY_INTERVAL-1;
      try{
        selectNpcRepair(this,actorId);
        if(!nav?.isCurrentBuild?.(nav.lastBuild)){
          const waitTicks=Math.min(AUTO_RECOVERY_NAV_LIMIT,(state.autoRecovery?.waitTicks??0)+AUTO_RECOVERY_INTERVAL);
          state.autoRecovery={status:'waiting-navigation',repairCount,waitTicks,reason:'NPC_REPAIR_NAVIGATION_NOT_READY'};
          if(waitTicks>=AUTO_RECOVERY_NAV_LIMIT||!nav?.ensureBuilt||
            (this.autoBuild?.navigation===nav&&this.autoBuild.failed)){
            stop('NPC_REPAIR_NAVIGATION_UNAVAILABLE');return;
          }
          if(this.autoBuild?.navigation!==nav||this.autoBuild.settled){
            const job={navigation:nav,settled:false,failed:false};this.autoBuild=job;
            // Only navigation's existing build cache may change asynchronously.
            // No actor progress, state or graph is written by the callback.
            Promise.resolve(nav.ensureBuilt()).then(result=>{job.settled=true;job.failed=!result?.success;},
              ()=>{job.settled=true;job.failed=true;});
          }
          // Other opted-in actors may proceed while this build is pending.
          continue;
        }
        const prepared=planLocalNpcRepair(this,actorId);
        const next=npcStateSchema.parse(prepared.state);
        if(prepared.record!==record||record.npc!==prepared.previousState)throw fail('NPC_REPAIR_STALE');
        record.npc=next;this.autoBuild=null;
      }catch(error){
        const code=typeof error?.code==='string'&&/^NPC_REPAIR_[A-Z_]+$/.test(error.code)?error.code:'NPC_REPAIR_LOCAL_ERROR';
        stop(code);
      }
      return;
    }
  }
  replayActors(){
    const result=[];
    for(const [actorId,record] of this.configured){
      const s=record.npc;
      if(!['mission','team'].includes(s.config.goal.kind))continue;
      // Exclude continuous clocks and pose streams. Keep exact physical
      // completion evidence and durable graph / recovery state.
      result.push({actorId,active:record.active!==false,state:{
        config:s.config,...(s.missionProgress?{missionProgress:s.missionProgress}:{}),
        ...(s.teamProgress?{teamProgress:s.teamProgress}:{}),
        ...(s.repairHistory?{repairHistory:s.repairHistory}:{}),
        ...(s.autoRecovery?{autoRecovery:s.autoRecovery}:{}),outcome:s.outcome
      }});
    }
    return result;
  }
  captureReplay(tick){
    if(!this.replay.recording)return;
    try{this.replay.capture(tick,this.replayActors());}
    catch{this.replay.stop('capture-error');}
  }
  update(active=null,tick=this.world.simulation?.tick ?? 0){
    const world=this.world;
    if(!this.configured.size||!world.ready||world.restoring||world.mutationOwner||world.history?.pending||world.history?.suspended||world.history?.applying||!world.locomotion)return;
    this.teams.update();
    const entries=this.entries(),assessments=new Map();
    const due=id=>!active||active.has(id)||this.pending.has(id)||tick%8===0;
    for(const [actorId,record] of entries){
      const state=this.stateFor(actorId,record);
      if(state.config.goal.kind==='team')continue;
      // Knowledge ages with runnable world ticks, even if its owner is
      // temporarily inactive. Deactivation must not make stale sight fresh.
      if(state.memory&&++state.memory.ageTicks>=state.config.memoryTicks)state.memory=null;
      for(let i=(state.memories?.length??0)-1;i>=0;i--)
        if(++state.memories[i].ageTicks>=state.config.memoryTicks)state.memories.splice(i,1);
      if(record.active===false||!state.config.enabled){this.stop(actorId,'NPC_DISABLED');continue;}
      if(state.delay>0)state.delay--;
      const action=this.pending.get(actorId);
      if(!action){
        // Existing resource waits must still advance on every simulation tick.
        if(state.config.goal.kind==='mission'&&((due(actorId)&&!state.delay)||
            state.missionProgress.some(p=>p.resourceWait&&!resourceFailure(p.lastFailure))))
          assessments.set(actorId,this.assessMission(actorId,state));
        continue;
      }
      if(action.state!==state||action.record!==record||action.locomotion!==world.locomotion){this.stop(actorId,'NPC_WORLD_CHANGED');continue;}
      if(!this.ownsRequest(actorId,action)||this.reserved(actorId,action.reservation)){
        this.stop(actorId,'NPC_INTERRUPTED');state.outcome='cancelled';state.delay=state.config.intervalTicks;continue;
      }
      if(action.carryRecord&&!heldIdentity(world,actorId,action.mission.goal.carrying,action.carryRecord)){
        this.stop(actorId,'NPC_CARRY_LOST');
        failMissionAttempt(action.mission.goal,action.mission.entry,'carry-unverified',action.mission.index);
        state.outcome='error';state.delay=Math.max(state.config.intervalTicks,60);continue;
      }
      if(--action.remaining<=0){
        this.stop(actorId,'NPC_DEADLINE');state.outcome='cancelled';state.delay=state.config.intervalTicks;
        if(action.effect)this.finishMissionOperation(actorId,action,'timeout');
        else if(action.mission)this.finishMissionRoute(actorId,action,'timeout');
        continue;
      }
      if(state.config.goal.kind==='follow'&&!state.memory&&!action.settled){
        this.stop(actorId,'NPC_MEMORY_EXPIRED');state.outcome='not-visible';state.delay=0;continue;
      }
      if(!action.settled)continue;
      if(this.hasRouteContinuation(action))continue;
      this.pending.delete(actorId);
      const status=action.phase==='plan'?'unreachable':action.phase==='portal'?
        (action.result?.status==='portal-traversed'&&action.result.physicsVerified?'arrived':action.result?.reason==='ACTION_CANCELLED'?'cancelled':'blocked'):action.result?.status;
      state.outcome=outcomes.has(status)?status:'error';
      if(action.effect){this.finishMissionOperation(actorId,action);continue;}
      if(action.mission){this.finishMissionRoute(actorId,action,status);continue;}
      if(state.outcome==='arrived'&&state.config.goal.kind==='patrol'){
        state.cursor=(state.cursor+1)%state.config.goal.waypoints.length;
        state.delay=Math.max(state.config.intervalTicks,state.config.goal.dwellTicks);
      }else state.delay=Math.max(state.config.intervalTicks,['blocked','unreachable','error'].includes(state.outcome)?60:0);
    }
    this.resolveResourceWaits(assessments);
    const positions=new Map();
    this.scheduler.run(active?entries.filter(([id])=>due(id)):entries,
      (actorId,record)=>active&&!active.has(actorId)?'background':this.effectiveTier(actorId,record,positions),(actorId,record)=>{
      const state=this.stateFor(actorId,record),action=this.pending.get(actorId);
      if(state.config.goal.kind==='team')return false;
      if(record.active===false||!state.config.enabled||state.delay||this.reserved(actorId))return false;
      if(action&&state.config.goal.kind!=='follow'&&!this.hasRouteContinuation(action))return false;
      if(!action&&world.locomotion.isBusy(actorId))return false;
      if(!action&&['patrol','follow'].includes(state.config.goal.kind)&&this.pending.size>=MAX_IN_FLIGHT)return false;
      const selection=!action&&state.config.goal.kind==='mission'?
        (assessments.get(actorId)?.open??[]).find(s=>s.goal.kind==='observe'||this.pending.size<MAX_IN_FLIGHT):null;
      if(!action&&state.config.goal.kind==='mission'&&!selection)return false;
      try{
        if(action&&(state.config.goal.kind==='patrol'||action.mission))this.advanceRoute(actorId,action);
        else if(action)this.refreshFollow(actorId,state,action);
        else if(selection)this.decideMission(actorId,record,state,selection);
        else this.decide(actorId,record,state);
      }catch{state.outcome='error';state.delay=Math.max(state.config.intervalTicks,60);}
      return true;
    },MAX_DECISIONS_PER_TICK);
    this.updateAutoRecovery();
  }
  observeTarget(actorId,state,targetId=state.config.goal.targetId){
    const {config}=state;
    const seen=this.world.agents.canSee(actorId,targetId,{radius:config.radius,horizontalFov:config.horizontalFov??360,verticalFov:config.verticalFov??180});
    const visible=seen.visible&&vec3.safeParse(seen.position).success;
    if(visible){
      const evidence={position:[...seen.position],ageTicks:0};
      if(config.goal.kind==='survey'){
        const index=state.memories.findIndex(m=>m.targetId===targetId);
        const next={targetId,...evidence};
        if(index<0)state.memories.push(next);else state.memories[index]=next;
      }else state.memory=evidence;
    }
    state.outcome=visible?'observed':'not-visible';
    state.delay=config.intervalTicks;
    return visible;
  }
  refreshFollow(actorId,state,action){
    // Re-observation shares the ordinary decision budget. Never peek at
    // an occluded target or cancel another owner's route.
    if(!this.observeTarget(actorId,state))return;
    const [x,,z]=state.memory.position,[px,,pz]=action.observedPosition;
    const own=this.world.physics.getPosition(actorId);
    const close=vec3.safeParse(own).success&&Math.hypot(x-own[0],z-own[2])<=state.config.goal.distance;
    if(close||Math.hypot(x-px,z-pz)>=Math.max(.75,state.config.goal.distance*.5)){
      this.stop(actorId,'NPC_TARGET_MOVED');
      state.outcome=close?'holding':'observed';
      // Defer replacement to the next budgeted decision; no double route.
      if(!close)state.delay=0;
    }
  }
  ownsRequest(actorId,action){
    if(action.effect)return action.reservation.isCurrent();
    const version=action.locomotion.requestVersion?.(actorId);
    return version===undefined||version===action.requestVersion;
  }
  currentAction(actorId,action){
    return this.pending.get(actorId)===action&&!action.controller.signal.aborted&&
      this.world.ready&&this.world.locomotion===action.locomotion&&this.world.store.has(actorId)&&
      this.world.store.get(actorId)===action.record&&this.stateFor(actorId,action.record)===action.state&&action.record.active!==false&&
      this.ownsRequest(actorId,action)&&!this.reserved(actorId);
  }
  hasRouteContinuation(action){
    if(action.effect||action.carryRecord||!action.settled||(action.state.config.goal.kind!=='patrol'&&!action.mission))return false;
    const result=action.result;
    if(action.phase==='direct')return result?.status==='unreachable'&&
      ['PARTIAL_PATH','NO_PATH'].includes(result.reason)&&Boolean(this.world.portals?.list().length);
    if(action.phase==='plan')return result?.reachable===true&&result.portalCount>0&&Array.isArray(result.legs)&&result.legs.length>0;
    if(action.phase==='walk'||action.phase==='portal'){
      const success=action.phase==='walk'?result?.status==='arrived':
        result?.status==='portal-traversed'&&result.committed===true&&result.physicsVerified===true;
      return success&&action.legIndex+1<action.legs.length;
    }
    return false;
  }
  launch(actorId,action,phase,operation,{walk=false}={}){
    action.phase=phase;action.settled=false;action.result=null;
    const settle=result=>{
      if(this.pending.get(actorId)!==action)return;
      action.settled=true;action.result=result;
    };
    try{
      const work=operation();
      if(walk)action.requestVersion=action.locomotion.requestVersion?.(actorId);
      Promise.resolve(work).then(settle,()=>settle({status:'error'}));
    }catch{settle({status:'error'});}
  }
  advanceRoute(actorId,action){
    if(!this.currentAction(actorId,action)||action.locomotion.isBusy(actorId)){
      this.stop(actorId,'NPC_INTERRUPTED');action.state.outcome='cancelled';action.state.delay=action.state.config.intervalTicks;return;
    }
    const world=this.world;
    if(action.phase==='direct'){
      this.launch(actorId,action,'plan',()=>world.portals.planRoute(actorId,action.target,{signal:action.controller.signal}));
      return;
    }
    if(action.phase==='plan'){action.legs=action.result.legs;action.legIndex=-1;}
    const leg=action.legs[++action.legIndex];
    if(leg.kind==='walk'){
      this.launch(actorId,action,'walk',()=>world.commands.navigate(actorId,leg.to,{speed:action.state.config.speed,owner:action}),{walk:true});
    }else if(leg.kind==='portal'){
      // Reuse the transactional, physical traversal command. Every portal
      // verifies live access and exit clearance; planned coordinates cannot
      // publish a pose, even if the world changed after planning.
      this.launch(actorId,action,'portal',()=>world.commands.traversePortal(actorId,leg.portalId,{
        signal:action.controller.signal,isCancelled:()=>!this.currentAction(actorId,action)
      }));
    }else{action.settled=true;action.result={status:'error'};}
  }
  finishMissionRoute(actorId,action,status){
    const {goal,entry,index}=action.mission,state=action.state;
    // Do not trust the navigation receipt (including snapped endpoints).
    // A visit is completed only by the actor's real current pose.
    let own=null;
    try{own=this.world.physics?.getPosition?.(actorId);}catch{/* No pose evidence. */}
    let carry=null;
    if(goal.carrying){try{carry=carryEvidence(this.world,actorId,goal.carrying,action.carryRecord);}catch{/* No live carry evidence. */}}
    if(status==='arrived'&&completeVisit(goal,entry,index,own,carry)){
      state.outcome='arrived';state.delay=state.config.intervalTicks;return;
    }
    if(status==='cancelled'){state.delay=state.config.intervalTicks;return;}
    const reason=status==='arrived'?(goal.carrying&&!carry?'carry-unverified':'position-unverified'):['unreachable','blocked','timeout'].includes(status)?status:'error';
    failMissionAttempt(goal,entry,reason,index);
    state.outcome=reason==='unreachable'?'unreachable':reason==='blocked'?'blocked':'error';
    state.delay=Math.max(state.config.intervalTicks,60);
  }
  startMissionOperation(actorId,record,state,{goal,entry}){
    const config=state.config,world=this.world;
    let effect;
    try{
      if(goal.kind==='actuate')effect=resolveMissionActuation(world,goal);
      else if(validCarryGoal(world,goal)){
        const objectId=goal.kind==='place'?goal.objectId:goal.targetId;
        effect={kind:goal.kind,targetId:goal.targetId,objectId,record:world.store.get(goal.targetId),object:world.store.get(objectId),surfaceId:goal.surfaceId,...(goal.fromSupport?{fromSupport:goal.fromSupport,sourceRecord:world.store.get(goal.fromSupport.targetId)}:{})};
      }
    }catch{/* Invalid asset contract. */}
    if(!effect){
      failMissionAttempt(goal,entry,'action-unsupported');state.outcome='error';state.delay=Math.max(config.intervalTicks,60);return;
    }
    // Never attach to an unrelated joint operation or pre-empt its owner.
    if(goal.kind==='actuate'&&world.interactions?.articulationTasks?.has(effect.targetId+':'+effect.partName)){state.delay=config.intervalTicks;return;}
    if(goal.kind==='pickup'&&goal.fromSupport){
      let proof=null;
      try{proof=sourceSupportEvidence(world,effect.objectId,goal.fromSupport);}catch{/* Missing physical evidence. */}
      if(!proof){failMissionAttempt(goal,entry,'action-unverified');state.outcome='error';state.delay=Math.max(config.intervalTicks,60);return;}
    }
    if(goal.kind==='place'&&!heldIdentity(world,actorId,effect.objectId,effect.object)){
      failMissionAttempt(goal,entry,'carry-unverified');state.outcome='error';state.delay=Math.max(config.intervalTicks,60);return;
    }
    if(effect.objectId&&world.interactions?.settleTasks?.has(effect.objectId)){state.delay=config.intervalTicks;return;}
    const reservation=world.agents.reserveTarget(actorId,effect.targetId,'npc-mission');
    if(!reservation.acquired){state.delay=config.intervalTicks;return;}
    const action={record,state,locomotion:world.locomotion,mission:{goal,entry},effect,reservation,
      controller:new AbortController(),remaining:ROUTE_DEADLINE_TICKS,settled:false,result:null};
    this.pending.set(actorId,action);
    const options={speed:config.speed,owner:action,reservation,signal:action.controller.signal};
    this.launch(actorId,action,goal.kind,()=>{
      if(goal.kind==='pickup')return world.commands.approachAndPickup(actorId,effect.targetId,{...options,...(goal.fromSupport?{fromSupport:goal.fromSupport}:{})});
      if(goal.kind==='place')return world.commands.approachAndPlace(actorId,effect.targetId,{...options,surfaceId:goal.surfaceId,expectedHeldId:effect.objectId});
      return world.commands.approachAndInteract(actorId,effect.targetId,effect.action,{...options,partName:effect.partName});
    });
  }
  finishMissionOperation(actorId,action,failure=null){
    const {goal,entry}=action.mission,state=action.state,result=action.result;
    try{
      if(!failure&&(result?.reason==='ACTION_CANCELLED_OR_TARGET_REMOVED'||result?.locomotion?.status==='cancelled')){
        state.outcome='cancelled';state.delay=state.config.intervalTicks;return;
      }
      let evidence=null;
      if(!failure&&action.reservation.isCurrent()){
        try{evidence=goal.kind==='actuate'?verifyMissionActuation(this.world,action.effect,result):verifyCarryOperation(this.world,actorId,action.effect,result);}catch{/* Missing live physical evidence. */}
      }
      if(evidence){
        entry.evidence=evidence;state.outcome='arrived';state.delay=state.config.intervalTicks;return;
      }
      failMissionAttempt(goal,entry,failure||'action-unverified');
      state.outcome='error';state.delay=Math.max(state.config.intervalTicks,60);
    }finally{action.reservation.release();}
  }
  decideMission(actorId,record,state,{goal,entry}){
    const config=state.config;
    if(['actuate','pickup','place'].includes(goal.kind)){this.startMissionOperation(actorId,record,state,{goal,entry});return;}
    if(goal.kind==='observe'){
      let seen;
      try{seen=this.world.agents.canSee(actorId,goal.targetId,{radius:config.radius,horizontalFov:config.horizontalFov??360,verticalFov:config.verticalFov??180});}
      catch{
        failMissionAttempt(goal,entry,'error');state.outcome='error';state.delay=Math.max(config.intervalTicks,60);return;
      }
      if(seen?.visible===true&&vec3.safeParse(seen.position).success){
        entry.evidence={kind:'observe',targetId:goal.targetId,position:[...seen.position]};state.outcome='observed';
      }else{failMissionAttempt(goal,entry,'not-visible');state.outcome='not-visible';}
      state.delay=config.intervalTicks;return;
    }
    const own=this.world.physics?.getPosition?.(actorId),choice=chooseDestination(goal,entry,own);
    if(!choice){state.outcome='error';state.delay=Math.max(config.intervalTicks,60);return;}
    let carried=null,carry=null;
    if(goal.carrying){
      carried=this.world.store.has(goal.carrying)?this.world.store.get(goal.carrying):null;
      try{carry=carryEvidence(this.world,actorId,goal.carrying,carried);}catch{/* No live carry evidence. */}
      if(!carry){
        failMissionAttempt(goal,entry,'carry-unverified',choice.index);
        state.outcome='error';state.delay=Math.max(config.intervalTicks,60);return;
      }
    }
    if(choice.arrived){
      completeVisit(goal,entry,choice.index,own,carry);state.outcome='arrived';state.delay=config.intervalTicks;return;
    }
    this.startRoute(actorId,record,state,choice.target,{goal,entry,index:choice.index},carried);
  }
  decide(actorId,record,state){
    const {config}=state,{goal}=config;
    if(goal.kind==='survey'){
      this.observeTarget(actorId,state,goal.targetIds[state.cursor]);
      state.cursor=(state.cursor+1)%goal.targetIds.length;
      return;
    }
    let target;
    if(goal.kind==='patrol')target=goal.waypoints[state.cursor];
    else{
      // Memory is updated only by physical visibility evidence, never by
      // reading the hidden target's current world transform.
      this.observeTarget(actorId,state);
      if(goal.kind==='watch'||!state.memory)return;
      const own=this.world.physics.getPosition(actorId);
      if(!vec3.safeParse(own).success)return;
      const [x,,z]=state.memory.position,dx=x-own[0],dz=z-own[2],d=Math.hypot(dx,dz);
      if(d<=goal.distance){state.outcome='holding';return;}
      target=[x-dx/d*goal.distance,own[1],z-dz/d*goal.distance];
    }
    this.startRoute(actorId,record,state,target);
  }
  startRoute(actorId,record,state,target,mission=null,carryRecord=null){
    const {config}=state,goal=config.goal,locomotion=this.world.locomotion;
    const action={record,state,locomotion,mission,carryRecord,target:[...target],controller:new AbortController(),requestVersion:locomotion.requestVersion?.(actorId),remaining:ROUTE_DEADLINE_TICKS,settled:false,result:null};
    if(goal.kind==='follow')action.observedPosition=[...state.memory.position];
    this.pending.set(actorId,action);
    this.launch(actorId,action,'direct',()=>this.world.commands.navigate(actorId,target,{speed:config.speed,owner:action}),{walk:true});
  }
}
