import {z} from 'zod';
import {advanceResourceWait,resourceWaitSchema,RESOURCE_WAIT_LIMIT} from './NpcResourceWait.js';
import {npcIdSchema as id,missionGoalSchema,missionProgressSchema,initMission,missionView,validMissionProgress,missionTargets,missionGoalTargets,acyclic} from './NpcMission.js';

const unique=items=>new Set(items).size===items.length;
const reasons=z.enum(['mission-failed','member-unavailable','target-removed','no-candidates','resource-timeout']);
const taskSchema=z.object({
  id,candidates:z.array(id).min(1).max(8).refine(unique),dependsOn:z.array(id).max(15).refine(unique).default([]),
  mission:missionGoalSchema,handoffFrom:id.optional()
}).strict();
// Handoff is a physical relay, not a direct reassignment of a hold anchor.
// A donor must finish by placing the exact object on the specified surface;
// the receiver starts with a source-verified pickup, using a different actor.
function validHandoffs(tasks){
  const byId=new Map(tasks.map(t=>[t.id,t])),handoffs=tasks.filter(t=>t.handoffFrom).map(t=>t.handoffFrom);
  if(new Set(handoffs).size!==handoffs.length)return false;
  return tasks.every(receiver=>{
    if(!receiver.handoffFrom)return true;
    const donor=byId.get(receiver.handoffFrom);
    if(!donor||!receiver.dependsOn.includes(donor.id)||donor.candidates.some(id=>receiver.candidates.includes(id)))return false;
    const roots=receiver.mission.goals.filter(g=>!g.dependsOn.length);
    const terminals=donor.mission.goals.filter(g=>!donor.mission.goals.some(other=>other.dependsOn.includes(g.id)));
    if(roots.length!==1||terminals.length!==1)return false;
    const pickup=roots[0],place=terminals[0];
    return pickup.kind==='pickup'&&pickup.fromSupport&&place.kind==='place'&&
      pickup.targetId===place.objectId&&pickup.fromSupport.targetId===place.targetId&&pickup.fromSupport.surfaceId===place.surfaceId;
  });
}
export const teamGoalSchema=z.object({kind:z.literal('team'),tasks:z.array(taskSchema).min(1).max(16).refine(acyclic,'Team dependencies must form a DAG').refine(validHandoffs,'Handoff requires distinct workers, a matching terminal place and a source-verified root pickup').refine(tasks=>tasks.every(task=>task.candidates.every(id=>!missionTargets(task.mission).includes(id))),'Worker cannot target itself')}).strict();
export const teamProgressSchema=z.object({
  retiredActors:z.array(id).max(64).refine(unique),
  tasks:z.array(z.object({
    id,attempts:z.array(z.object({actorId:id,reason:reasons}).strict()).max(8),
    assignment:z.object({actorId:id,progress:missionProgressSchema}).strict().nullable(),
    lastFailedAssignment:z.object({actorId:id,progress:missionProgressSchema}).strict().optional(),
    failure:reasons.nullable(),resourceWait:resourceWaitSchema.optional()
  }).strict()).min(1).max(16)
}).strict();

export const teamTargets=goal=>goal.tasks.flatMap(t=>missionTargets(t.mission));
export const teamMembers=goal=>[...new Set(goal.tasks.flatMap(t=>t.candidates))];
export const readOnlyTask=task=>task.mission.goals.every(g=>g.kind==='observe'||(g.kind==='visit'&&!g.carrying));
export const initTeam=goal=>({retiredActors:[],tasks:goal.tasks.map(({id})=>({id,attempts:[],assignment:null,failure:null}))});

export function teamView(goal,progress){
  const indices=new Map(goal.tasks.map((t,i)=>[t.id,i])),states=new Map();
  const status=id=>{
    if(states.has(id))return states.get(id);
    const i=indices.get(id),task=goal.tasks[i],entry=progress.tasks[i];
    const result=entry.assignment&&missionView(task.mission,entry.assignment.progress);
    let value;
    if(entry.failure)value='failed';
    else if(result?.status==='completed')value='completed';
    else {
      const parents=task.dependsOn.map(status);
      value=parents.some(s=>s==='failed'||s==='blocked')?'blocked':
        parents.every(s=>s==='completed')?(entry.assignment?'running':'ready'):'waiting';
    }
    states.set(id,value);return value;
  };
  const tasks=progress.tasks.map((entry,i)=>({...entry,status:status(entry.id),
    ...(entry.assignment?{mission:missionView(goal.tasks[i].mission,entry.assignment.progress)}:{})}));
  return {status:tasks.every(t=>t.status==='completed')?'completed':tasks.some(t=>['ready','waiting','running'].includes(t.status))?'running':'failed',tasks};
}

export function validTeamProgress(goal,progress){
  if(!progress||progress.tasks.length!==goal.tasks.length)return false;
  const members=teamMembers(goal);
  if(progress.retiredActors.some(id=>!members.includes(id)))return false;
  const completed=new Set(),active=new Set();
  for(let i=0;i<goal.tasks.length;i++){
    const t=goal.tasks[i],e=progress.tasks[i],a=e.assignment;
    if(e.failure==='resource-timeout'&&e.resourceWait?.ticks!==RESOURCE_WAIT_LIMIT)return false;
    if(e.resourceWait&&(e.resourceWait.cycle||!['worker-busy','worker-cargo'].includes(e.resourceWait.reason)||
      (e.failure!=='resource-timeout'&&e.resourceWait.ticks>=RESOURCE_WAIT_LIMIT)))return false;
    if(e.id!==t.id||!unique(e.attempts.map(a=>a.actorId))||e.attempts.some(a=>!t.candidates.includes(a.actorId))||
      (!readOnlyTask(t)&&e.attempts.length))return false;
    if(e.lastFailedAssignment){
      const last=e.lastFailedAssignment;
      if(a||!readOnlyTask(t)||!e.attempts.some(x=>x.actorId===last.actorId&&x.reason==='mission-failed')||
        !validMissionProgress(t.mission,last.progress)||missionView(t.mission,last.progress).status!=='failed')return false;
    }
    if(a){
      if(!t.candidates.includes(a.actorId)||e.attempts.some(x=>x.actorId===a.actorId)||!validMissionProgress(t.mission,a.progress))return false;
      if(missionView(t.mission,a.progress).status==='completed'){
        if(e.failure||e.resourceWait)return false;
        completed.add(t.id);
      }else if(!e.failure){
        if(active.has(a.actorId)||progress.retiredActors.includes(a.actorId))return false;
        active.add(a.actorId);
      }
    }
  }
  return goal.tasks.every((t,i)=>{
    const e=progress.tasks[i];
    return !(e.assignment||e.attempts.length||e.resourceWait)||t.dependsOn.every(id=>completed.has(id));
  });
}

/** Coordination owns only assignment metadata. Workers run the normal
 * fixed-step NPC engine, with their progress array stored on the coordinator. */
export class NpcTeamCoordinator {
  constructor(npcs){this.npcs=npcs;this.workers=new Map();}
  get world(){return this.npcs.world;}
  worker(actorId){return this.workers.get(actorId);}
  release(actorId,reason){
    if(!this.workers.has(actorId))return;
    this.npcs.stop(actorId,reason);
    this.workers.delete(actorId);this.npcs.ordered=null;
  }
  clear(){for(const id of [...this.workers.keys()])this.release(id,'NPC_TEAM_WORLD_CHANGED');}
  detachLeader(leaderId){
    for(const [actorId,w] of [...this.workers])if(w.leaderId===leaderId)this.release(actorId,'NPC_TEAM_REMOVED');
  }
  teams(){
    return [...this.npcs.configured].filter(([,r])=>r.npc.config.goal.kind==='team').sort(([a],[b])=>a.localeCompare(b));
  }
  failTask(task,entry,reason){
    const assignment=entry.assignment;
    delete entry.resourceWait;
    if(assignment&&readOnlyTask(task)&&reason!=='target-removed'){
      if(reason==='mission-failed'&&missionView(task.mission,assignment.progress).status==='failed')
        entry.lastFailedAssignment=structuredClone(assignment);
      else delete entry.lastFailedAssignment;
      entry.attempts.push({actorId:assignment.actorId,reason});entry.assignment=null;
    }else entry.failure=reason;
  }
  retire(actorId,reason='member-unavailable'){
    // Permanent for this policy: deleted/recreated IDs and explicit takeover
    // cannot silently acquire the old assignment.
    this.release(actorId,'NPC_TEAM_MEMBER_RETIRED');
    for(const [leaderId,leader] of this.teams()){
      const {goal}=leader.npc.config,p=leader.npc.teamProgress;
      if(!teamMembers(goal).includes(actorId))continue;
      if(!p.retiredActors.includes(actorId))p.retiredActors.push(actorId);
      for(let i=0;i<goal.tasks.length;i++){
        const t=goal.tasks[i],e=p.tasks[i];
        if(e.failure||e.assignment?.actorId!==actorId||missionView(t.mission,e.assignment.progress).status==='completed')continue;
        this.failTask(t,e,reason);
      }
    }
  }
  forget(id){
    this.detachLeader(id);this.retire(id);
    for(const [leaderId,leader] of this.teams()){
      if(leaderId===id)continue;
      const {goal}=leader.npc.config,p=leader.npc.teamProgress;
      for(let i=0;i<goal.tasks.length;i++){
        const t=goal.tasks[i],e=p.tasks[i];
        if(!t.mission.goals.some((g,index)=>missionGoalTargets(g).includes(id)&&!e.assignment?.progress[index]?.evidence))continue;
        if(e.assignment&&this.worker(e.assignment.actorId)?.leaderId===leaderId&&this.worker(e.assignment.actorId)?.taskId===t.id)
          this.release(e.assignment.actorId,'NPC_TEAM_TARGET_REMOVED');
        e.failure='target-removed';delete e.resourceWait;
      }
    }
  }
  available(id,task,existing=false){
    const world=this.world,record=world.store.has(id)?world.store.get(id):null;
    if(!record||record.manifest?.type!=='agent'||!record.manifest.actions?.includes('navigate'))return 'unavailable';
    if(record.npc)return 'unavailable';
    if(task.mission.goals.some(g=>g.kind==='pickup'||g.kind==='place'||g.carrying)&&!record.manifest.embodiment?.holdAnchor)return 'unavailable';
    if(record.active===false)return existing?'unavailable':'busy';
    if(this.worker(id)||this.npcs.reserved(id)||world.locomotion.isBusy(id))return 'busy';
    // No unrelated cargo is silently inherited by a newly assigned worker.
    if(!existing&&world.interactions?.heldByAgent?.(id))return 'busy';
    return 'ready';
  }
  waitForWorker(entry,actorId,existing=false){
    const cargo=!existing&&this.world.interactions?.heldByAgent?.(actorId);
    entry.resourceWait=advanceResourceWait(entry.resourceWait,{reason:cargo?'worker-cargo':'worker-busy',resourceId:cargo||actorId,ownerId:actorId});
    if(entry.resourceWait.ticks===RESOURCE_WAIT_LIMIT)entry.failure='resource-timeout';
  }
  attach(leaderId,leader,task,entry){
    delete entry.resourceWait;
    const actorId=entry.assignment.actorId,record=this.world.store.get(actorId);
    const {goal,scheduling,...config}=leader.npc.config;
    const worker={leaderId,taskId:task.id,record,state:{config:{...config,goal:task.mission,
      ...(scheduling?.kind==='priority'?{scheduling}:{})},cursor:0,delay:0,memory:null,outcome:'idle',missionProgress:entry.assignment.progress}};
    this.workers.set(actorId,worker);this.npcs.ordered=null;
  }
  update(){
    for(const [leaderId,leader] of this.teams()){
      const {goal,enabled}=leader.npc.config,p=leader.npc.teamProgress;
      if(!enabled||leader.active===false){this.detachLeader(leaderId);continue;}
      for(let i=0;i<goal.tasks.length;i++){
        const task=goal.tasks[i],entry=p.tasks[i],assignment=entry.assignment;
        if(!assignment||entry.failure)continue;
        const actorId=assignment.actorId,w=this.worker(actorId);
        const result=missionView(task.mission,assignment.progress);
        if(result.status!=='running'){
          if(w?.leaderId===leaderId&&w.taskId===task.id)this.release(actorId,'NPC_TEAM_TASK_FINISHED');
          if(result.status==='failed')this.failTask(task,entry,'mission-failed');
          continue;
        }
        if(w?.leaderId===leaderId&&w.taskId===task.id){
          if(!this.world.store.has(actorId)||this.world.store.get(actorId)!==w.record||w.record.active===false||w.record.npc){
            this.release(actorId,'NPC_TEAM_MEMBER_UNAVAILABLE');this.failTask(task,entry,'member-unavailable');
          }
          continue;
        }
        const availability=this.available(actorId,task,true);
        if(availability==='unavailable'||p.retiredActors.includes(actorId)||w){
          this.failTask(task,entry,'member-unavailable');continue;
        }
        if(availability==='ready')this.attach(leaderId,leader,task,entry);
        else this.waitForWorker(entry,actorId,true);
      }
      const view=teamView(goal,p);
      for(let i=0;i<goal.tasks.length;i++){
        if(view.tasks[i].status!=='ready')continue;
        const task=goal.tasks[i],entry=p.tasks[i];
        const candidates=task.candidates.filter(id=>!p.retiredActors.includes(id)&&!entry.attempts.some(a=>a.actorId===id));
        const available=candidates.map(id=>[id,this.available(id,task)]);
        const selected=available.find(([,state])=>state==='ready');
        if(!selected){
          if(available.every(([,state])=>state==='unavailable')){entry.failure='no-candidates';delete entry.resourceWait;}
          else this.waitForWorker(entry,available.find(([,state])=>state==='busy')[0]);
          continue;
        }
        delete entry.lastFailedAssignment;
        entry.assignment={actorId:selected[0],progress:initMission(task.mission)};
        this.attach(leaderId,leader,task,entry);
      }
    }
  }
}
