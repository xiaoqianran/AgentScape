import {z} from 'zod';
import {npcIdSchema as id,npcPositionSchema as position,missionGoalSchema,missionProgressSchema,missionGoalTargets,missionView,validMissionProgress,initMission,atDestination} from './NpcMission.js';
import {teamGoalSchema,teamView,validTeamProgress} from './NpcTeamCoordinator.js';

export const MAX_NPC_REPAIRS=3;
export const AUTO_RECOVERY_INTERVAL=30;
export const AUTO_RECOVERY_NAV_LIMIT=600;
const retryReasons=['unreachable','blocked','not-visible','position-unverified','timeout'];
const candidate=z.object({id,position,cost:z.number().finite().nonnegative()}).strict();
const reason=z.string().trim().min(1).max(500);
export const npcRepairChoiceSchema=z.object({candidateId:id.nullable(),reason}).strict();
export const npcRepairProposalSchema=z.object({
  workerId:id,taskId:id.optional(),goalId:id,repairCount:z.number().int().min(0).max(MAX_NPC_REPAIRS-1),
  candidateId:id,position,reason
}).strict();
export const npcRepairContextSchema=z.object({
  actorId:id,workerId:id,taskId:id.optional(),goalId:id,repairCount:z.number().int().min(0).max(MAX_NPC_REPAIRS-1),
  mission:missionGoalSchema,progress:missionProgressSchema,workerPosition:position,focusPosition:position,
  candidates:z.array(candidate).max(8)
}).strict().refine(c=>validMissionProgress(c.mission,c.progress)&&
  missionView(c.mission,c.progress).status==='failed'&&missionView(c.mission,c.progress).goals.some(p=>p.id===c.goalId&&p.status==='failed')&&
  new Set(c.candidates.map(p=>p.id)).size===c.candidates.length,'Invalid recovery context');
export const npcRepairHistorySchema=z.array(z.object({
  workerId:id,taskId:id.optional(),goalId:id,previous:missionProgressSchema.element,
  waypointId:id,position,reason,strategy:z.literal('local').optional(),priorTeamAttempt:z.object({actorId:id,reason:z.literal('mission-failed')}).strict().optional()
}).strict()).max(MAX_NPC_REPAIRS);
const fail=code=>Object.assign(new Error(code),{code});
const round=n=>Math.round(n*10)/10||0;
const equals=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const retryable=(g,p)=>!p.evidence&&retryReasons.includes(p.lastFailure)&&
  (g.kind==='observe'&&p.lastFailure==='not-visible'||g.kind==='visit'&&!g.carrying);
const failedGoal=(mission,progress)=>{
  if(mission.goals.length>=16||missionView(mission,progress).status!=='failed')return null;
  if(progress.some(p=>p.lastFailure==='target-removed'))return null;
  const view=missionView(mission,progress);
  const index=mission.goals.findIndex((g,i)=>view.goals[i].status==='failed'&&retryable(g,progress[i]));
  return index<0?null:{index,goal:mission.goals[index],entry:progress[index]};
};
export function validRepairHistory(state){
  if(state.repairHistory===undefined)return true;
  if(!['mission','team'].includes(state.config.goal.kind))return false;
  const root=state.config.goal,seen=new Set();
  for(const h of state.repairHistory){
    const task=root.kind==='team'?root.tasks.find(t=>t.id===h.taskId):null;
    const mission=root.kind==='team'?task?.mission:root;
    if(!mission||(root.kind==='mission'&&(h.taskId!==undefined||h.priorTeamAttempt!==undefined))||
      (task&&!task.candidates.includes(h.workerId)))return false;
    const helper=mission.goals.find(g=>g.id===h.waypointId),original=mission.goals.find(g=>g.id===h.goalId);
    const key=JSON.stringify([h.taskId??null,h.waypointId]);
    if(seen.has(key)||!original||helper?.kind!=='visit'||helper.carrying||
      helper.destinations.length!==1||!equals(helper.destinations[0],h.position)||!original.dependsOn.includes(helper.id)||
      h.previous.id!==h.goalId||!retryable(original,h.previous)||
      h.previous.failedAttempts!==(original.kind==='visit'?original.destinations.length:original.maxAttempts)||
      (h.priorTeamAttempt&&h.priorTeamAttempt.actorId!==h.workerId))return false;
    seen.add(key);
  }
  return true;
}

/** Select a terminal failed, idle mission, never a running or externally
 * controlled worker. All original goals remain authoritative. */
export function selectNpcRepair(npcs,actorId){
  const world=npcs.world,record=npcs.actor(actorId),state=record.npc,root=state?.config.goal;
  if(!state||!state.config.enabled||record.active===false||!['mission','team'].includes(root.kind))
    throw fail('NPC_REPAIR_NO_FAILED_PLAN');
  const repairCount=state.repairHistory?.length??0;
  if(repairCount>=MAX_NPC_REPAIRS)throw fail('NPC_REPAIR_LIMIT');
  const eligibleWorker=workerId=>{
    if(!world.store.has(workerId))return false;
    const worker=world.store.get(workerId);
    return worker.active!==false&&worker.manifest?.type==='agent'&&worker.manifest.actions?.includes('navigate')&&
      !npcs.pending.has(workerId)&&!npcs.teams.worker(workerId)&&!npcs.reserved(workerId)&&
      !world.locomotion?.isBusy(workerId)&&!world.interactions?.heldByAgent?.(workerId)&&
      (workerId===actorId||!worker.npc);
  };
  const select=(workerId,mission,progress,extra={})=>{
    const failed=failedGoal(mission,progress);
    if(!failed||!eligibleWorker(workerId))return null;
    // Do not reopen targets invalidated by deletion or admit a removed entity.
    // Only unfinished goals need live references; completed evidence is historical.
    if(mission.goals.some((g,i)=>!progress[i].evidence&&missionGoalTargets(g).some(id=>
      !world.store.has(id)||world.store.get(id).active===false)))return null;
    return {actorId,workerId,record,state,root,mission,progress,repairCount,...failed,...extra};
  };
  if(root.kind==='mission'){
    const selected=select(actorId,root,state.missionProgress);
    if(selected)return selected;
  }else if(teamView(root,state.teamProgress).status==='failed'&&
    ![...npcs.teams.workers.values()].some(w=>w.leaderId===actorId)){
    for(let i=0;i<root.tasks.length;i++){
      const task=root.tasks[i],entry=state.teamProgress.tasks[i];
      if(!['mission-failed','no-candidates'].includes(entry.failure))continue;
      const assignment=entry.assignment??entry.lastFailedAssignment;
      if(!assignment||state.teamProgress.retiredActors.includes(assignment.actorId))continue;
      const selected=select(assignment.actorId,task.mission,assignment.progress,{taskId:task.id,taskIndex:i,teamEntry:entry});
      if(selected)return selected;
    }
  }
  throw fail('NPC_REPAIR_NO_SAFE_FAILURE');
}

function candidatePositions(npcs,selection){
  const {world}=npcs,{goal,entry,workerId,state}=selection;
  const own=world.physics?.getPosition?.(workerId);
  const focus=goal.kind==='observe'?world.physics?.getPosition?.(goal.targetId):goal.destinations[entry.triedDestinations.at(-1)??0];
  if(!position.safeParse(own).success||!position.safeParse(focus).success)throw fail('NPC_REPAIR_POSITION_UNAVAILABLE');
  const radius=goal.kind==='observe'?Math.min(3,state.config.radius*.55):1.5;
  const points=[];
  for(let i=0;i<8;i++){
    const angle=i*Math.PI/4;
    const point=[round(focus[0]+Math.cos(angle)*radius),round(own[1]),round(focus[2]+Math.sin(angle)*radius)];
    if(!position.safeParse(point).success||Math.hypot(point[0]-own[0],point[2]-own[2])<.5)continue;
    if(goal.kind==='observe'&&Math.hypot(...point.map((n,i)=>n-focus[i]))>=state.config.radius)continue;
    if(goal.kind==='visit'&&goal.destinations.some(target=>atDestination(point,target,goal.tolerance)))continue;
    if(state.repairHistory?.some(h=>h.workerId===workerId&&equals(h.position,point)))continue;
    points.push({id:'approach-'+i,position:point});
  }
  return {workerPosition:[...own],focusPosition:[...focus],points};
}
async function checkCandidate(npcs,selection,workerPosition,point){
  const navigation=npcs.world.navigation;
  if(!navigation?.findPath)return null;
  const route=await navigation.findPath(workerPosition,point.position,{maxSnapDistance:.25,endTolerance:.2});
  if(!route.reachable||!navigation.isRouteCurrent(route)||!Number.isFinite(route.cost)||route.cost<0)return null;
  // A failed visit must still reach one of its ORIGINAL destinations. Never
  // substitute the helper position for the requested endpoint.
  if(selection.goal.kind==='visit'){
    let reachable=false;
    for(const destination of selection.goal.destinations){
      const final=await navigation.findPath(point.position,destination,{maxSnapDistance:.25,endTolerance:.2});
      if(final.reachable&&navigation.isRouteCurrent(final)){reachable=true;break;}
    }
    if(!reachable)return null;
  }
  return {...point,cost:route.cost};
}
function sameSelection(a,b){
  return a.record===b.record&&a.state===b.state&&a.workerId===b.workerId&&a.taskId===b.taskId&&
    a.goal.id===b.goal.id&&a.entry===b.entry&&a.repairCount===b.repairCount;
}

export async function captureNpcRepairContext(npcs,actorId){
  const s=selectNpcRepair(npcs,actorId),{workerPosition,focusPosition,points}=candidatePositions(npcs,s);
  const candidates=[];
  for(const point of points){
    const checked=await checkCandidate(npcs,s,workerPosition,point);
    if(checked)candidates.push(checked);
  }
  if(!sameSelection(s,selectNpcRepair(npcs,actorId)))throw fail('NPC_REPAIR_STALE');
  return npcRepairContextSchema.parse({actorId,workerId:s.workerId,...(s.taskId?{taskId:s.taskId}:{}),goalId:s.goal.id,
    repairCount:s.repairCount,mission:s.mission,progress:s.progress,workerPosition,focusPosition,candidates});
}

/** Construct the change from Runtime data, not from an LLM-authored graph.
 * The old goal definitions, dependencies and all other progress are retained. */
export function buildNpcRepair(selection,proposal){
  const {mission,progress,goal,index,state,root}=selection;
  const next=structuredClone(mission);
  let helperId='recovery_'+(selection.repairCount+1);
  while(next.goals.some(g=>g.id===helperId))helperId+='_';
  const helper={id:helperId,kind:'visit',dependsOn:[...goal.dependsOn],destinations:[[...proposal.position]],tolerance:.3};
  next.goals[index].dependsOn.push(helperId);
  next.goals.push(helper);
  const nextMission=missionGoalSchema.parse(next);
  const nextProgress=structuredClone(progress);
  const previous=structuredClone(nextProgress[index]);
  const fresh=initMission(nextMission);
  nextProgress[index]=fresh[index];nextProgress.push(fresh.at(-1));
  if(!validMissionProgress(nextMission,nextProgress))throw fail('NPC_REPAIR_INVALID_PROGRESS');
  const nextState=structuredClone(state);
  const history={workerId:selection.workerId,...(selection.taskId?{taskId:selection.taskId}:{}),goalId:goal.id,previous,
    waypointId:helperId,position:proposal.position,reason:proposal.reason};
  if(root.kind==='team'){
    const task=nextState.config.goal.tasks[selection.taskIndex],entry=nextState.teamProgress.tasks[selection.taskIndex];
    task.mission=nextMission;
    if(!entry.assignment){
      const attempt=entry.attempts.find(a=>a.actorId===selection.workerId&&a.reason==='mission-failed');
      if(!attempt)throw fail('NPC_REPAIR_INVALID_ASSIGNMENT');
      history.priorTeamAttempt=attempt;
      entry.attempts=entry.attempts.filter(a=>a.actorId!==selection.workerId);
    }
    delete entry.lastFailedAssignment;
    entry.assignment={actorId:selection.workerId,progress:nextProgress};entry.failure=null;
    nextState.config.goal=teamGoalSchema.parse(nextState.config.goal);
    if(!validTeamProgress(nextState.config.goal,nextState.teamProgress))throw fail('NPC_REPAIR_INVALID_PROGRESS');
  }else{
    nextState.config.goal=nextMission;nextState.missionProgress=nextProgress;
  }
  nextState.repairHistory=[...(nextState.repairHistory??[]),history];
  delete nextState.autoRecovery;
  nextState.delay=0;nextState.outcome='idle';
  if(!validRepairHistory(nextState))throw fail('NPC_REPAIR_INVALID_HISTORY');
  return {state:nextState,history};
}

export async function prepareNpcRepair(npcs,actorId,raw){
  const proposal=npcRepairProposalSchema.parse(raw),selection=selectNpcRepair(npcs,actorId);
  if(proposal.workerId!==selection.workerId||proposal.taskId!==selection.taskId||
    proposal.goalId!==selection.goal.id||proposal.repairCount!==selection.repairCount)throw fail('NPC_REPAIR_STALE');
  const {workerPosition,points}=candidatePositions(npcs,selection);
  const point=points.find(p=>p.id===proposal.candidateId&&equals(p.position,proposal.position));
  if(!point||!await checkCandidate(npcs,selection,workerPosition,point))throw fail('NPC_REPAIR_WAYPOINT_UNAVAILABLE');
  const current=selectNpcRepair(npcs,actorId);
  if(!sameSelection(selection,current))throw fail('NPC_REPAIR_STALE');
  const fresh=candidatePositions(npcs,current);
  if(!fresh.points.some(p=>p.id===point.id&&equals(p.position,point.position))||Math.hypot(...fresh.workerPosition.map((n,i)=>n-workerPosition[i]))>.1)
    throw fail('NPC_REPAIR_STALE');
  const result=buildNpcRepair(current,{...proposal,position:[...point.position]});
  return {...result,record:current.record,previousState:current.state};
}

/** The model selects one grounded alternative or declines. It cannot author
 * new objectives, dependencies, retry budgets, credentials or progress. */
export function reviewNpcRepairChoice(rawContext,rawChoice){
  const context=npcRepairContextSchema.parse(rawContext),choice=npcRepairChoiceSchema.parse(rawChoice);
  if(choice.candidateId===null)return {schema:'agentscape.npc-repair-draft',schemaVersion:1,status:'review-required',...choice,proposal:null};
  const selected=context.candidates.find(c=>c.id===choice.candidateId);
  if(!selected)throw fail('NPC_REPAIR_UNKNOWN_CANDIDATE');
  const proposal=npcRepairProposalSchema.parse({workerId:context.workerId,...(context.taskId?{taskId:context.taskId}:{}),
    goalId:context.goalId,repairCount:context.repairCount,candidateId:selected.id,position:selected.position,reason:choice.reason});
  return {schema:'agentscape.npc-repair-draft',schemaVersion:1,status:'draft',...choice,proposal};
}
/** A local recovery is selected and applied in the same simulation tick.
 * No network call, no asynchronous graph write, and no alternate endpoint
 * may satisfy the original visit. The caller warms a dirty navmesh first. */
export function planLocalNpcRepair(npcs,actorId){
  const selection=selectNpcRepair(npcs,actorId),nav=npcs.world.navigation;
  if(!nav?.isCurrentBuild?.(nav.lastBuild))throw fail('NPC_REPAIR_NAVIGATION_NOT_READY');
  const obstacles=nav.reconcileDynamicObstacles();
  if(!obstacles.success)throw fail('NPC_REPAIR_NAVIGATION_NOT_READY');
  const {workerPosition,points}=candidatePositions(npcs,selection);
  const options={maxSnapDistance:.25,endTolerance:.2,scope:'current',build:nav.lastBuild,dynamicObstacles:obstacles};
  const route=(a,b)=>nav.queryReadyPath(a,b,options);
  const valid=r=>r?.reachable&&nav.isRouteCurrent(r)&&Number.isFinite(r.cost)&&r.cost>=0;
  const candidates=[];
  for(const point of points){
    const r=route(workerPosition,point.position);
    if(!valid(r))continue;
    if(selection.goal.kind==='visit'&&!selection.goal.destinations.some(end=>valid(route(point.position,end))))continue;
    candidates.push({...point,cost:r.cost});
  }
  candidates.sort((a,b)=>a.cost-b.cost||a.id.localeCompare(b.id));
  const chosen=candidates[0];
  if(!chosen)throw fail('NPC_REPAIR_NO_REACHABLE_CANDIDATE');
  const current=selectNpcRepair(npcs,actorId);
  if(!sameSelection(selection,current))throw fail('NPC_REPAIR_STALE');
  const proposal=npcRepairProposalSchema.parse({workerId:current.workerId,...(current.taskId?{taskId:current.taskId}:{}),
    goalId:current.goal.id,repairCount:current.repairCount,candidateId:chosen.id,position:chosen.position,
    reason:'Local recovery: shortest verified candidate path to retry the original goal.'});
  const result=buildNpcRepair(current,proposal);
  result.history.strategy='local';
  return {...result,record:current.record,previousState:current.state};
}