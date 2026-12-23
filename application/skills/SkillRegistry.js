import { skillValidator, schemaDetails } from './SkillInputContract.js';

// Return bounded schema issues to the model, never rejected raw input values.
function validationDetails(error) {
  if (!Array.isArray(error?.issues)) return [];
  const flatten = issues => issues.flatMap(issue => {
    if (issue.code !== 'invalid_union' || !Array.isArray(issue.errors)) return [issue];
    const branches = issue.errors.filter(Array.isArray);
    if (!branches.length) return [issue];
    const ranked = branches.map(items => ({
      items, depth:Math.max(0, ...items.map(item => item.path?.length || 0))
    })).sort((a, b) => b.depth - a.depth || a.items.length - b.items.length);
    return flatten(ranked[0].items);
  });
  return flatten(error.issues).slice(0, 12).map(issue => ({
    path:Array.isArray(issue.path) ? issue.path.join('.') : '',
    code:issue.code || 'invalid_input',
    message:String(issue.message || 'Invalid input').slice(0, 240)
  }));
}
const objectSchema = (skill) => ({
  type: 'object',
  properties: skill.properties || {},
  required: skill.required || [],
  additionalProperties: false
});

const VERIFIED_STATUSES = new Set(['action-completed', 'arrived', 'held', 'placed', 'dropped', 'recovery-cleaned', 'repair-applied']);
const BLOCKED_STATUSES = new Set(['blocked', 'unreachable', 'interaction-blocked', 'pickup-blocked', 'place-blocked']);
const FAILED_STATUSES = new Set(['action-failed', 'place-failed']);
const UNVERIFIED_STATUSES = new Set(['action-unverified', 'place-unverified', 'cancelled']);
const REQUESTED_STATUSES = new Set(['moving', 'interaction-requested']);
BLOCKED_STATUSES.add("connection-required");
for (const status of ["generation-failed","generation-cancelled","generation-expired"]) FAILED_STATUSES.add(status);
for (const status of ["provider-succeeded","artifact-imported"]) UNVERIFIED_STATUSES.add(status);
for (const status of ["generation-pending","generation-cancelling"]) REQUESTED_STATUSES.add(status);

function classifyResult(result) {
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    if(result.schema==='agentscape.scene-result' && result.operation==='interact') {
      const verified=result.status==='succeeded' && result.verification?.status==='verified'
        && result.verification.evidence != null && result.outcome?.verified !== false;
      if (result.status === 'succeeded' && result.value?.status === 'project-action-completed' && !verified)
        return { state:result.value.verificationRequested ? 'unverified' : 'accepted', verified:false, status:result.status, reason:'PROJECT_ACTION_UNVERIFIED' };
      return {state:verified?'verified':result.status==='cancelled'?'unverified':'failed',verified,status:result.status,
        reason:verified?null:result.value?.reason || result.diagnostics?.[0]?.code || 'SCENE_INTERACTION_UNVERIFIED'};
    }
    if(result.schema==='agentscape.scene-result') {
      if(result.status==='failed' || result.status==='quarantined' || result.status==='cancelled')
        return {state:'failed',verified:false,status:result.status,reason:result.diagnostics?.[0]?.code || 'SCENE_OPERATION_FAILED'};
      if(result.status==='succeeded' && result.mutation==='committed')
        return {state:'committed',verified:false,status:'committed'};
    }
    const toolError = typeof result.error === 'string'
      || (result.error && typeof result.error === 'object' && (result.error.code || result.code));
    if (toolError) return { state:'error', verified:false, reason:result.code || result.error?.code || 'TOOL_ERROR' };
    if(result.status==='portal-blocked'&&result.committed===false)return {state:'blocked',verified:false,status:result.status,reason:result.reason||null};
    if(result.status==='portal-traversed'){
      const pose=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
      const verified=result.committed===true&&result.physicsVerified===true&&result.movement==='portal'&&result.walked===false&&pose(result.from)&&pose(result.to);
      return {state:verified?'verified':'unverified',verified,status:result.status,...(!verified?{reason:'POST_CONDITION_NOT_VERIFIED'}:{})};
    }
    if (result.committed === false || result.rolledBack === true) return { state:'failed', verified:false, reason:result.reason || 'BATCH_NOT_COMMITTED' };
    if (result.accepted === false) return { state:'failed', verified:false, reason:result.reason || 'RESULT_NOT_ACCEPTED' };
    if (result.ok === false) return { state:'failed', verified:false, reason:result.reason || 'RESULT_NOT_OK' };
    const status = typeof result.status === 'string' ? result.status : null;
    if (status) {
      if (status === 'running' || status === 'executing') return {state:'executing',verified:false,status};
      if (status === 'accepted' || status === 'queued') return {state:'accepted',verified:false,status};
      if (status === 'authoring-provisional') return { state:'unverified', verified:false, status, reason:'ASSET_PROVISIONAL' };
      if (status === 'authoring-code-applied') return { state:'accepted', verified:null, status };
      if (status === 'authoring-code-rejected') return { state:'failed', verified:false, status, reason:result.reason || 'AUTHORING_CODE_REJECTED' };
      if (status === 'authoring-code-empty') return { state:'noop', verified:false, status, reason:'AUTHORING_CODE_NO_CHANGE' };
      if (status === 'authoring-verified') {
        const evidence = result.verification;
        const verified = evidence?.physics?.registered === true && evidence.physics.placement?.checked === true
          && evidence.physics.placement.clear === true && evidence.navigation?.success === true
          && ['verified', 'not-applicable'].includes(evidence.interaction?.status);
        return { state:verified ? 'verified' : 'unverified', verified, status };
      }
      if(status==='world-action-completed') return result.verified===true && typeof result.evidenceKind==='string' && result.after
        ? {state:'verified',verified:true,status} : {state:'unverified',verified:false,status,reason:'POST_CONDITION_NOT_VERIFIED'};
      if (VERIFIED_STATUSES.has(status)) {
        if (status === 'arrived' || status === 'held' || status === 'repair-applied') {
          const vector=v=>Array.isArray(v) && v.length===3 && v.every(Number.isFinite);
          const observed=status==='arrived' ? result.targetReached===true && vector(result.position) && vector(result.target)
            : status==='held' ? Boolean(result.id && result.heldBy?.kind==='human' ||
                result.actorId && result.targetId && result.attachment==='kinematic-anchor' &&
                (result.alreadyHeld===true || result.heldBy?.id===result.actorId || result.transfer?.clear===true && vector(result.anchor?.position)))
            : result.accepted===true && Number.isFinite(result.before?.hard) &&
                Number.isFinite(result.after?.hard) && result.after.hard<=result.before.hard && result.applied?.length>0;
          return {state:observed?'verified':'unverified',verified:observed,status,...(!observed?{reason:'POST_CONDITION_NOT_VERIFIED'}:{})};
        }
        const contractVerified = status === 'action-completed'
          ? result.targetReached === true && result.settled === true
          : status === 'placed'
            ? result.supportVerified === true && result.settled === true
            : status === 'dropped'
              ? result.released === true && result.settled === true && result.stillHeld === false
              : status === 'recovery-cleaned'
                ? result.released === true && result.settled === true && result.sweepClear === true && result.contactClear === true
                : true;
        return contractVerified
          ? { state:'verified', verified:true, status }
          : { state:'unverified', verified:false, status, reason:'POST_CONDITION_NOT_VERIFIED' };
      }
      if (BLOCKED_STATUSES.has(status) || status.endsWith('-blocked')) return { state:'blocked', verified:false, status, reason:result.reason || null };
      if (FAILED_STATUSES.has(status) || status.endsWith('-failed')) return { state:'failed', verified:false, status, reason:result.reason || null };
      if (UNVERIFIED_STATUSES.has(status) || status.endsWith('-unverified')) return { state:'unverified', verified:false, status, reason:result.reason || null };
      if (REQUESTED_STATUSES.has(status) || status.endsWith('-requested')) return { state:'requested', verified:false, status, reason:result.reason || null };
      if (status === 'asset-ready' || status === 'world-ready') {
        const verified=result.admission?.status==='ready';
        return {state:verified?'verified':'unverified',verified,status,evidenceKind:'admission'};
      }
      if (status === 'asset-provisional') return { state:'unverified', verified:false, status, reason:'ASSET_PROVISIONAL' };
      if (status === 'asset-rejected') return { state:'failed', verified:false, status, reason:'ASSET_REJECTED' };
      if (status === 'world-accepted') {
        const verified=result.failedCount===0 && Array.isArray(result.checks) && result.checks.length>0 &&
          result.verifiedCount===result.checks.length && result.checks.every(check=>check.verified===true);
        return {state:verified?'verified':'unverified',verified,status};
      }
      if (status === 'world-incomplete') return { state:'unverified', verified:false, status, reason:result.reason || result.replay?.reason || 'WORLD_ACCEPTANCE_INCOMPLETE' };
      if (status === 'world-provisional') return { state:'unverified', verified:false, status, reason:'WORLD_PROVISIONAL' };
      if (status === 'world-rejected') return { state:'failed', verified:false, status, reason:result.reason || 'WORLD_REJECTED' };
      if (status === 'empty') return { state:'noop', verified:false, status, reason:'NO_ACTIVE_OBJECT' };
      if (status === 'recovery-stale') return { state:'noop', verified:false, status, reason:result.reason || 'RECOVERY_STALE' };
    }
    if (result.requested === true) return { state:'requested', verified:false, reason:'REQUEST_ONLY' };
    // Persistence/atomicity is not independent evidence of a world effect.
    if (result.committed === true && result.rolledBack !== true) return {state:'committed',verified:false,status:status || 'committed'};
    if (result.accepted === true) return {state:'accepted',verified:false,status:status || 'accepted'};
  }
  return { state:'accepted', verified:null };
}

const BATCH_REJECT_STATES = new Set(['blocked', 'failed', 'unverified', 'requested', 'executing', 'error', 'noop']);

export class SkillRegistry {
  constructor({ policy, trace, runtime } = {}) {
    this.policy = policy;
    this.trace = trace;
    this.runtime = runtime;
    this.skills = new Map();
  }

  register(skill) {
    if (!skill?.name || typeof skill.handler !== 'function') throw new Error('Skill requires name and handler');
    if (this.skills.has(skill.name)) throw new Error(`Skill already registered: ${skill.name}`);
    const registered = { version:'1.0.0', permissions:[], required:[], properties:{}, mutates:false, history:true, manualMutation:false, batchable:true, auxiliary:false, agent:true, ...skill };
    const parameters = structuredClone(objectSchema(registered));
    this.skills.set(skill.name, { ...registered, parameters });
    return this;
  }

  unregister(name) { return this.skills.delete(name); }

  get(name) { return this.skills.get(name); }

  definitions() {
    return [...this.skills.values()]
      .filter((skill) => skill.agent)
      .map((skill) => ({ name:skill.name, description:skill.description, parameters:structuredClone(skill.parameters) }));
  }

  authorization(name, context = {}) {
    const skill=this.skills.get(name);
    if (!skill) return {allow:false,profile:context.profile || 'builder',missing:[],required:[],reason:'SKILL_NOT_FOUND'};
    const profile=context.profile || 'builder';
    const decision=this.policy?.evaluate({profile,required:skill.permissions}) ?? {allow:true,profile,missing:[]};
    return { ...decision, required:[...skill.permissions] };
  }

  executionPolicy(name, result) {
    const skill = this.skills.get(name);
    const outcome = classifyResult(result);
    const mutates = Boolean(skill?.mutates);
    return {
      mutates,
      history:skill?.history !== false,
      barrier:mutates,
      auxiliary:Boolean(skill?.auxiliary),
      tracksUnresolved:!skill?.auxiliary,
      batchable:skill?.batchable !== false,
      batchAcceptable:!BATCH_REJECT_STATES.has(outcome.state) && !(outcome.state === 'accepted' && outcome.verified === false),
      outcome
    };
  }

  async invoke(name, input = {}, context = {}) {
    const skill = this.skills.get(name);
    if (!skill) return { success:false, error:{ code:'not_found', message:`Unknown skill: ${name}` } };

    const missing = skill.parameters.required.filter((key) => input?.[key] === undefined);
    if (missing.length) return { success:false, error:{ code:'invalid_input', message:`Missing required fields: ${missing.join(', ')}` } };
    // Compile on first use so opening a world does not compile its whole tool catalog.
    const validate=skill.inputContract ||= skillValidator(skill.parameters);
    if (!validate(input)) {
      const details=schemaDetails(validate.errors);
      return { success:false, error:{ code:'invalid_input', message:`Invalid input at ${details[0]?.path || 'root'}: ${details[0]?.message || 'Invalid input'}`, details } };
    }
    const validation = skill.validate?.(input,context);
    if (validation?.ok === false) return { success:false, error:{ code:'invalid_input', message:validation.message } };

    const actor = context.actor || 'agent';
    const decision = this.authorization(name,context);
    const policyEvent = this.trace?.emit('policy.decision', { skill:name, allow:decision.allow, missing:decision.missing }, { actor });
    if (!decision.allow) return { success:false, error:{ code:'forbidden', message:`Missing permissions: ${decision.missing.join(', ')}` } };

    const execute = () => skill.handler(input, { runtime:this.runtime, registry:this, context });
    try {
      let result;
      if (skill.mutates && !skill.manualMutation && !context.skipHistory) {
        if (skill.history === false && this.runtime?.exclusiveMutation) result=await this.runtime.exclusiveMutation(`skill:${name}`,execute);
        else if (this.runtime?.mutate) {
          const args = ['skill:'+name, execute, { source:actor, skill:name, input }];
          if (skill.transformOnly) args.push({transformOnly:true});
          result = await this.runtime.mutate(...args);
        }
        else result=await execute();
      } else result=await execute();
      this.trace?.emit('skill.executed', { skill:name, version:skill.version, input, result:result ?? { ok:true } }, { actor, causedBy:policyEvent ? [policyEvent.seq] : [] });
      return { success:true, result:result ?? { ok:true } };
    } catch (error) {
      const details = validationDetails(error);
      const code = details.length ? 'invalid_input' : error.code || 'handler_error';
      // Zod's formatted error includes every branch of an invalid union. The
      // bounded field diagnostics below are more actionable and cheaper to send.
      const message = details.length
        ? `Invalid input at ${details[0].path || 'root'}: ${details[0].message}`
        : error.message;
      this.trace?.emit('skill.failed', { skill:name, input, error:message, code }, { actor });
      return { success:false, error:{ code, message,
        ...(details.length ? { details } : {}) } };
    }
  }
}
