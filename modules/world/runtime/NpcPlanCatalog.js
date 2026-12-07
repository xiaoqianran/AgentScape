import {z} from 'zod';
import {npcIdSchema as id,npcPositionSchema,missionGoalSchema,missionTargets} from './NpcMission.js';
import {teamGoalSchema} from './NpcTeamCoordinator.js';
import {compileInteractionContract} from './interaction/InteractionContract.js';
import {validCarryGoal} from './NpcMissionCarry.js';

export const npcPlanGoalSchema=z.union([missionGoalSchema,teamGoalSchema]);
const entitySchema=z.object({
  id,assetId:id,position:npcPositionSchema.nullable(),navigate:z.boolean(),holdAnchor:z.boolean(),
  configured:z.boolean(),busy:z.boolean(),heldObject:id.nullable(),carryable:z.boolean(),
  surfaces:z.array(id).max(32),actions:z.array(z.object({action:id,partName:id}).strict()).max(64)
}).strict();
export const npcPlanCatalogSchema=z.object({
  actorId:id,entities:z.array(entitySchema).min(1).max(128),truncated:z.boolean()
}).strict().refine(c=>new Set(c.entities.map(e=>e.id)).size===c.entities.length&&c.entities.some(e=>e.id===c.actorId&&e.navigate),'Invalid planning catalog');
const quote=z.string().min(1).max(2000);
export const npcPlanDraftSchema=z.object({
  goal:npcPlanGoalSchema.nullable(),complete:z.boolean(),
  requirements:z.array(z.object({quote,goalId:id,taskId:id.optional()}).strict()).max(256),
  unresolved:z.array(z.object({quote,reason:z.string().min(1).max(500)}).strict()).max(32)
}).strict();

export function captureNpcPlanCatalog(npcs,actorId){
  const world=npcs.world;
  npcs.actor(actorId);
  if(world.store.get(actorId).active===false)throw new Error('NPC_PLAN_ACTOR_INACTIVE');
  const candidates=world.store.list().filter(([id,r])=>r.active!==false&&id.length<=128&&id.length>0);
  const navigable=r=>r.manifest?.type==='agent'&&r.manifest.actions?.includes('navigate')===true;
  candidates.sort(([a,ra],[b,rb])=>Number(b===actorId)-Number(a===actorId)||Number(navigable(rb))-Number(navigable(ra))||a.localeCompare(b));
  let truncated=candidates.length>128;
  const entities=candidates.slice(0,128).map(([id,r])=>{
    let position=null;
    try{const value=world.physics?.getPosition?.(id);if(npcPositionSchema.safeParse(value).success)position=[...value];}catch{/* No physical pose. */}
    let actions=[];
    try{actions=compileInteractionContract(r.manifest).contracts.filter(c=>['prismatic','revolute'].includes(r.manifest.parts?.[c.target.partName]?.joint?.type))
      .map(c=>({action:c.action,partName:c.target.partName})).filter(c=>c.action.length<=128&&c.partName.length<=128);}catch{/* Invalid capability contract. */}
    const surfaces=(r.manifest.surfaces??[]).map(s=>s.id).filter(s=>typeof s==='string'&&s.length>0&&s.length<=128);
    if(actions.length>64||surfaces.length>32)truncated=true;
    const navigate=navigable(r);
    const held=navigate?world.interactions?.heldByAgent?.(id):null;
    return {id,assetId:String(r.assetId??r.manifest.id??id).slice(0,128)||id,position,navigate,holdAnchor:Boolean(r.manifest.embodiment?.holdAnchor),
      configured:Boolean(r.npc||npcs.teams.worker(id)),busy:navigate&&Boolean(world.locomotion?.isBusy(id)||npcs.reserved(id)),
      heldObject:held||null,carryable:Boolean(validCarryGoal(world,{kind:'pickup',targetId:id})),surfaces:surfaces.slice(0,32),actions:actions.slice(0,64)};
  });
  return npcPlanCatalogSchema.parse({actorId,entities,truncated});
}

const invalid=code=>Object.assign(new Error(code),{code});
/** Check the model's references against the bounded authoring observation.
 * This is not physical reachability or natural-language entailment proof. */
export function validateNpcPlanReferences(goal,catalog){
  const entities=new Map(catalog.entities.map(e=>[e.id,e]));
  const actor=entities.get(catalog.actorId);
  const check=(mission,workers)=>{
    for(const worker of workers){
      const member=entities.get(worker);
      if(!member?.navigate)throw invalid('NPC_PLAN_UNKNOWN_MEMBER');
      if(missionTargets(mission).includes(worker))throw invalid('NPC_PLAN_SELF_TARGET');
      if(mission.goals.some(g=>g.kind==='pickup'||g.kind==='place'||g.carrying)&&!member.holdAnchor)
        throw invalid('NPC_PLAN_MEMBER_CAPABILITY');
    }
    for(const g of mission.goals){
      if(g.kind==='visit'){
        if(g.carrying&&!entities.get(g.carrying)?.carryable)throw invalid('NPC_PLAN_CARRY_UNSUPPORTED');
        continue;
      }
      const target=entities.get(g.targetId);
      if(!target||target.id===actor.id)throw invalid('NPC_PLAN_UNKNOWN_TARGET');
      if(g.kind==='actuate'&&target.actions.filter(a=>a.action===g.action&&(!g.partName||a.partName===g.partName)).length!==1)
        throw invalid('NPC_PLAN_ACTION_UNSUPPORTED');
      if(g.kind==='pickup'&&!target.carryable)throw invalid('NPC_PLAN_CARRY_UNSUPPORTED');
      if(g.kind==='pickup'&&g.fromSupport&&!entities.get(g.fromSupport.targetId)?.surfaces.includes(g.fromSupport.surfaceId))throw invalid('NPC_PLAN_SUPPORT_UNSUPPORTED');
      if(g.kind==='place'&&(!entities.get(g.objectId)?.carryable||!target.surfaces.some(s=>!g.surfaceId||s===g.surfaceId)))
        throw invalid('NPC_PLAN_SUPPORT_UNSUPPORTED');
    }
  };
  if(goal.kind==='mission')check(goal,[catalog.actorId]);
  else for(const t of goal.tasks){
    if(t.candidates.some(id=>id===catalog.actorId||entities.get(id)?.configured))throw invalid('NPC_PLAN_MEMBER_UNAVAILABLE');
    check(t.mission,t.candidates);
  }
}

export function reviewNpcPlan(prompt,raw,catalog){
  const draft=npcPlanDraftSchema.parse(raw);
  const expected=new Map();
  const key=(taskId,goalId)=>JSON.stringify([taskId??null,goalId]);
  if(draft.goal?.kind==='mission')for(const g of draft.goal.goals)expected.set(key(null,g.id),false);
  if(draft.goal?.kind==='team')for(const t of draft.goal.tasks)for(const g of t.mission.goals)expected.set(key(t.id,g.id),false);
  for(const req of draft.requirements){
    const ref=key(req.taskId,req.goalId);
    if(!prompt.includes(req.quote)||!expected.has(ref))throw invalid('NPC_PLAN_SOURCE_MISMATCH');
    expected.set(ref,true);
  }
  if(draft.unresolved.some(r=>!prompt.includes(r.quote)))throw invalid('NPC_PLAN_SOURCE_MISMATCH');
  if(draft.goal)validateNpcPlanReferences(draft.goal,catalog);
  const reviewRequired=!draft.complete||!draft.goal||draft.unresolved.length>0||[...expected.values()].some(v=>!v);
  return {schema:'agentscape.npc-plan-draft',schemaVersion:1,status:reviewRequired?'review-required':'draft',...draft,
    coverage:'source-linked-not-semantic-proof',catalogTruncated:catalog.truncated};
}
