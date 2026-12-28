// Host-owned policies only. A purpose or generated recipe cannot award benefits.
// Runtime tickets are process-local and never exported to resident memory.
import * as z from 'zod/v4';
import {installationDigest,recipeIdentity} from './ResidentInstallations.mjs';

const key=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const approvedPolicies=new WeakSet();
const effectTerms=z.strictObject({
  policyId:key,requiredCheck:z.string().min(1).max(80),
  enjoymentDelta:z.int().min(1).max(20)
});
const policies=z.array(effectTerms.extend({
  target:key.optional(),recipe:key,version:z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),recipeSha256:hash
})).max(128);
const fail=()=>Object.assign(Error('INVALID_RESIDENT_EFFECT_POLICY'),{code:'INVALID_RESIDENT_EFFECT_POLICY'});
// Only owner-supplied terms may be bound; identities come from the approval.
export function bindInstallationEffect({id,recipe},terms,compiled){
  const checked=effectTerms.safeParse(terms);if(!checked.success)throw fail();
  const policy={...checked.data,target:id,recipe:recipe.id,version:recipe.version,recipeSha256:recipe.sha256};
  // Reject a nonexistent/insufficient physical check at approval, not later
  // while opening a district. Reopening independently validates its live policy.
  compileResidentEffects(new Map([[recipe.id+'@'+recipe.version,compiled]]),[policy]);
  return policy;
}
const sourceFor=source=>source==='asset'?'physical-articulation':source;
export function compileResidentEffects(catalog,input=[]){
  const map=new Map(),ids=new Set(),parsed=policies.safeParse(input);
  if(!parsed.success)throw fail();
  for(const policy of parsed.data){
    const ref=policy.recipe+'@'+policy.version,compiled=catalog.get(ref);
    const check=compiled?.criteria.find(c=>c.id===policy.requiredCheck);
    const binding=policy.target?policy.target+':'+ref:ref;
    if(!compiled||recipeIdentity(compiled).sha256!==policy.recipeSha256||ids.has(policy.policyId)||map.has(binding)||
      check?.kind!=='interaction-verified'||!['physical-articulation','native-physics'].includes(sourceFor(check.source))||
      !compiled.recipe.steps.some(s=>sourceFor(s.source)===sourceFor(check.source)&&s.name.toUpperCase()===check.capability&&
        (!check.partName||!s.partName||s.partName===check.partName)))throw fail();
    ids.add(policy.policyId);
    const admitted=Object.freeze({...policy,policySha256:installationDigest(policy)});
    approvedPolicies.add(admitted);map.set(binding,admitted);
  }
  return map;
}
const tickets=new WeakMap(),issuedByScene=new WeakMap();
// SceneJobController retains at most 128 jobs; never grow a second ledger.
function reserveJob(scene,id){
  let issued=issuedByScene.get(scene);
  if(!issued)issuedByScene.set(scene,issued=new Set());
  if(issued.has(id))return false;
  if(issued.size>=128)for(const old of issued){try{scene.getJob(old);}catch{issued.delete(old);}}
  if(issued.size>=128)return false;
  issued.add(id);return true;
}
const uuid=z.uuid();
const jobPattern=/^job_[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function verifiedPhysicalJob(job,actor,target,name,partName){
  const evidence=job?.result?.verification?.evidence;
  return jobPattern.test(job?.id??'')&&job.status==='succeeded'&&job.result.verification.status==='verified'&&
    job.result.outcome?.verified===true&&job.result.outcome.physicsVerified===true&&
    evidence?.actorId===actor&&evidence.targetId===target&&
    evidence.action?.toUpperCase()===name&&(!partName||evidence.partName===partName);
}

// This is called only with the direct result of runSkillRecipe, never with a
// historical receipt. The exact fresh physical job must still be live.
export function stageResidentEffect(use,{policy,result,scene,actor,target,action,scope,authorized}){
  if(!approvedPolicies.has(policy)||policy.target&&policy.target!==target||!scope||scope.actorId!==actor||!uuid.safeParse(scope.worldKey).success||
    !Number.isSafeInteger(scope.gameMinute)||scope.gameMinute<0)return;
  try{
    if(!use.verified||result.status!=='succeeded'||result.verification?.status!=='verified'||
      result.outcome?.physicsVerified!==true||!authorized())return;
    const check=result.value.checks.find(c=>c.id===policy.requiredCheck);
    const step=result.value.steps.find(s=>s.jobId===check?.evidence?.commandId);
    if(check?.kind!=='interaction-verified'||check.verified!==true||check.targetId!==target||
      !step||step.target!==target||sourceFor(step.source)!==check.evidence.source||
      step.name.toUpperCase()!==check.expected||step.partName!==check.evidence.partName||
      !use.jobs.includes(step.jobId)||!verifiedPhysicalJob(scene.getJob(step.jobId),actor,target,check.expected,step.partName))return;
    const {revision,tick}=scene.inspectPhysics({id:target});
    if(!Number.isSafeInteger(revision)||revision<0||!Number.isSafeInteger(tick)||tick<0||!reserveJob(scene,step.jobId))return;
    Object.freeze(use.jobs);Object.freeze(use);
    tickets.set(use,{scene,actor,action,target,worldKey:scope.worldKey,minute:scope.gameMinute,revision,tick,
      jobId:step.jobId,name:check.expected,partName:step.partName,policy,authorized});
  }catch{/* Missing proof means no benefit; physical success remains separate. */}
}

export function settleResidentEffect(use,{action,scope,minute,before}){
  const ticket=tickets.get(use);
  if(!ticket)return;
  tickets.delete(use); // An attempted consumption is never replayable.
  try{
    if(scope?.scene!==ticket.scene||scope.actorId!==ticket.actor||scope.worldKey!==ticket.worldKey||
      minute!==ticket.minute||scope.gameMinute!==minute||action!==ticket.action||
      !ticket.authorized()||ticket.scene.getRevision()!==ticket.revision||
      ticket.scene.inspectPhysics({id:ticket.target}).tick!==ticket.tick||
      !verifiedPhysicalJob(ticket.scene.getJob(ticket.jobId),ticket.actor,ticket.target,ticket.name,ticket.partName))return;
    const {policy}=ticket,after=Math.min(100,before+policy.enjoymentDelta);
    return {kind:'resident-game-rule',policyId:policy.policyId,policySha256:policy.policySha256,
      recipeSha256:policy.recipeSha256,requiredCheck:policy.requiredCheck,jobId:ticket.jobId,
      worldRevision:ticket.revision,worldTick:ticket.tick,requested:policy.enjoymentDelta,before,after,actual:after-before};
  }catch{/* Scene retired or grant revoked. */}
}
