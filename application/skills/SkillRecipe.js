import * as z from 'zod/v4';
import { compileWorldAcceptance } from '../../modules/world/verification/WorldAcceptance.js';

const fail = code => Object.assign(new Error(code), { code });
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/)
  .refine(v => !['constructor', 'prototype'].includes(v));
const entity = z.string().min(1).max(256);
const scalar = z.union([z.string().max(256), z.number().finite(), z.boolean(), z.null()]);
const arg = z.union([scalar, z.array(scalar).max(16)]);
const step = z.strictObject({
  slot: key, source: z.enum(['asset', 'native-physics']), name: entity,
  partName: entity.optional(), args: z.record(key, arg).default({})
});
export const skillRecipeInputSchema = z.strictObject({
  schema: z.literal('agentscape.skill-recipe'), schemaVersion: z.literal(1),
  id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/),
  version: z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),
  description: z.string().min(1).max(500),
  slots: z.array(key).min(1).max(8), steps: z.array(step).min(1).max(16)
});
const compiledRecipes = new WeakSet();
const freeze = value => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
const referenceFields = ['targetId', 'subject', 'object'];
const boundedJson = (value, maxBytes) => {
  // Reject non-data objects/callbacks before normalization; recipe input is JSON, not code.
  const inspect = (item, depth = 0) => {
    if (depth > 12) throw fail('SKILL_RECIPE_DATA_LIMIT');
    if (item === null || typeof item === 'string' || typeof item === 'boolean' ||
        (typeof item === 'number' && Number.isFinite(item))) return;
    if (!item || typeof item !== 'object' ||
        (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item))))
      throw fail('SKILL_RECIPE_INVALID_DATA');
    for (const [name, child] of Object.entries(item)) {
      if (['__proto__','constructor','prototype'].includes(name)) throw fail('SKILL_RECIPE_INVALID_DATA');
      inspect(child, depth + 1);
    }
  };
  inspect(value);
  const json = JSON.stringify(value);
  if (new TextEncoder().encode(json).length > maxBytes) throw fail('SKILL_RECIPE_DATA_LIMIT');
  return JSON.parse(json);
};

/**
 * A data-only composition of registered actions. The trusted caller supplies
 * acceptance criteria separately; compiling is not approval or publication.
 * Slots are logical roles, never an actor or persistent scene/entity identity.
 */
export function compileSkillRecipe(input, trustedCriteria) {
  const recipe = skillRecipeInputSchema.parse(boundedJson(input, 24_576));
  const slots = new Set(recipe.slots);
  if (slots.size !== recipe.slots.length || recipe.steps.some(s => !slots.has(s.slot)))
    throw fail('SKILL_RECIPE_INVALID_SLOTS');
  const criteria = boundedJson(trustedCriteria, 12_288);
  if (!Array.isArray(criteria) || criteria.length < 1 || criteria.length > 16)
    throw fail('SKILL_RECIPE_ACCEPTANCE_REQUIRED');
  const checks = compileWorldAcceptance(criteria).checks;
  // An existing scene/object alone cannot prove that a new skill worked.
  if (!checks.some(c => ['state-equals', 'interaction-verified', 'relation-exists'].includes(c.kind)) ||
      checks.some(c => !['world-valid','object-exists','state-equals','interaction-verified','relation-exists'].includes(c.kind)))
    throw fail('SKILL_RECIPE_ACCEPTANCE_REQUIRED');
  for (const check of checks) {
    const refs = referenceFields.map(field => check[field]).filter(Boolean).concat(check.objectAnyOf ?? []);
    if (refs.some(ref => !slots.has(ref))) throw fail('SKILL_RECIPE_UNKNOWN_SLOT');
  }
  const compiled = freeze({ recipe, criteria:checks });
  compiledRecipes.add(compiled);
  return compiled;
}

function assertCompiled(compiled) {
  if (!compiledRecipes.has(compiled)) throw fail('SKILL_RECIPE_NOT_COMPILED');
}
function bind(compiled, input) {
  const bindings = z.record(key, entity).parse(boundedJson(input, 4_096));
  const { slots } = compiled.recipe;
  if (Object.keys(bindings).length !== slots.length || slots.some(s => !Object.hasOwn(bindings,s)) ||
      new Set(Object.values(bindings)).size !== slots.length) throw fail('SKILL_RECIPE_INVALID_BINDINGS');
  return bindings;
}
function bindCriteria(criteria, bindings) {
  return criteria.map(check => {
    const value = { ...check };
    for (const field of referenceFields) if (value[field]) value[field] = bindings[value[field]];
    if (value.objectAnyOf) value.objectAnyOf = value.objectAnyOf.map(slot => bindings[slot]);
    return value;
  });
}
/** Read-only, trusted trial baseline using the exact same criteria binding. */
export function inspectSkillRecipeCriteria(scene,compiled,input) {
  assertCompiled(compiled);
  return scene.verify(bindCriteria(compiled.criteria,bind(compiled,input)));
}
const terminal = job => job.status !== 'running';
const verifiedJob = (job, requirePhysics) => job.status === 'succeeded' &&
  job.result?.verification?.status === 'verified' &&
  job.result.verification.evidence != null && job.result?.outcome?.verified === true &&
  (!requirePhysics || job.result?.outcome?.physicsVerified === true);

/**
 * Host-only operation, for a fresh isolated trial or an admitted live recipe.
 * The caller owns serialization/persistence of the authority. The function
 * deliberately reports partial mutations on failure, rather than pretending a
 * compound action succeeded atomically or undoing unrelated world writes.
 * The optional waiter may pump an existing headless world; its return value is
 * never trusted as evidence. Jobs always come from SceneFacade.
 */
export async function runSkillRecipe(scene, compiled, {
  actor, bindings:input, authorize, checkAvailability, waitJob, signal, requirePhysics = false, actorCapabilities
} = {}) {
  assertCompiled(compiled);
  entity.parse(actor);
  if (typeof authorize !== 'function') throw fail('SKILL_RECIPE_AUTHORIZATION_REQUIRED');
  if (actorCapabilities !== undefined && typeof actorCapabilities !== 'function') throw fail('SKILL_RECIPE_INVALID_RESOLVER');
  if (checkAvailability !== undefined && typeof checkAvailability !== 'function') throw fail('SKILL_RECIPE_INVALID_AVAILABILITY');
  const { recipe, criteria } = compiled, bindings = bind(compiled, input);
  const steps = [];
  let attempted = false;
  let checks = [];
  const report = (status, reason) => {
    const ok = status === 'succeeded';
    return { schema:'agentscape.scene-result', schemaVersion:1, operation:'interact',
      status, mutation:attempted ? (ok ? 'committed' : 'unknown') : 'none',
      value:{ recipeId:recipe.id, version:recipe.version, steps, checks, ...(reason ? {reason} : {}) },
      verification:{status:ok?'verified':'unverified',evidence:{steps,checks}},
      outcome:{state:ok?'verified':'failed',verified:ok,
        physicsVerified:ok&&steps.every(s=>s.outcome?.physicsVerified===true)},
      diagnostics:reason?[{code:reason}]:[] };
  };
  const permitted = (target, request) => authorize({actor,target,request}) === true;
  const cancelled = () => report('cancelled','SKILL_RECIPE_CANCELLED');
  for (const target of Object.values(bindings)) {
    if (!permitted(target, null)) return report('failed','SKILL_RECIPE_FORBIDDEN');
  }
  for (const s of recipe.steps) {
    if (signal?.aborted) return cancelled();
    const target = bindings[s.slot];
    const request = { action:'invoke', actor, target, source:s.source, name:s.name,
      ...(s.partName ? {partName:s.partName} : {}), args:structuredClone(s.args) };
    if (!permitted(target, request)) return report('failed','SKILL_RECIPE_FORBIDDEN');
    let job;
    try {
      const visible = actorCapabilities ? actorCapabilities({actor,target,request}) : scene.inspect(target,{actor}).capabilities;
      const capabilities = visible.filter(c =>
        c.source===s.source && c.name===s.name && (s.partName===undefined || c.partName===s.partName));
      if (capabilities.length !== 1) return report('failed','SKILL_RECIPE_CAPABILITY_UNAVAILABLE');
      if (capabilities[0].partName && !request.partName) {
        request.partName = capabilities[0].partName;
        if (!permitted(target,request)) return report('failed','SKILL_RECIPE_FORBIDDEN');
      }
      if (checkAvailability) {
        // Independent of permission, after actual capability resolution and
        // immediately before creating this step's job. Earlier receipts remain.
        try {
          const available=checkAvailability({actor,target,request:freeze(structuredClone(request))});
          if (available!==true) {
            if (available?.then) Promise.resolve(available).catch(()=>{});
            return report('failed','SKILL_RECIPE_CONDITION_UNAVAILABLE');
          }
        } catch { return report('failed','SKILL_RECIPE_CONDITION_UNAVAILABLE'); }
      }
      attempted = true;
      // Trusted host may resolve an actor-scoped admission, never substitute
      // an executor or a job receipt. Both paths create a new live Scene Job.
      if(actorCapabilities&&!capabilities[0].admission)return report('failed','SKILL_RECIPE_FORBIDDEN');
      job=actorCapabilities ? scene.interactActor(request,capabilities[0].admission) : scene.interact(request);
    } catch (error) {
      return report('failed',error.code || 'SKILL_RECIPE_ADMISSION_FAILED');
    }
    const abort = () => { try { scene.cancelJob(job.id); } catch { /* terminal/closed */ } };
    try {
      signal?.addEventListener('abort',abort,{once:true});
      if (signal?.aborted) abort();
      if (waitJob) {
        await waitJob({scene,job,signal});
        if (!terminal(scene.getJob(job.id))) { abort(); return report('failed','SKILL_RECIPE_JOB_UNCERTAIN'); }
      }
      // Terminal status is visible just before the job's busy-lock finalizer.
      // Join the actual job promise even after a headless pump sees terminal.
      await scene.waitJob(job.id);
    } catch {
      abort();
      // Do not issue another action or a success receipt after uncertain work.
      return report('failed','SKILL_RECIPE_JOB_UNCERTAIN');
    } finally {
      signal?.removeEventListener('abort',abort);
    }
    try { job = scene.getJob(job.id); }
    catch { return report('failed','SKILL_RECIPE_JOB_UNCERTAIN'); }
    if (!terminal(job)) { abort(); return report('failed','SKILL_RECIPE_JOB_UNCERTAIN'); }
    steps.push({ jobId:job.id, target, source:s.source, name:s.name,
      ...(request.partName ? {partName:request.partName} : {}), status:job.status,
      verification:job.result?.verification?.status ?? 'unverified', outcome:job.result?.outcome ?? null,
      evidence:job.result?.verification?.evidence ?? null, diagnostics:job.result?.diagnostics ?? [] });
    if (signal?.aborted || job.status==='cancelled') return report('cancelled','SKILL_RECIPE_CANCELLED');
    if (!verifiedJob(job,requirePhysics)) return report('failed','SKILL_RECIPE_STEP_UNVERIFIED');
  }
  if (signal?.aborted) return cancelled();
  for (const target of Object.values(bindings)) {
    if (!permitted(target,null)) return report('failed','SKILL_RECIPE_FORBIDDEN');
  }
  try {
    const result = scene.verify(bindCriteria(criteria, bindings));
    checks = result.value?.checks ?? [];
    if (result.verification?.status !== 'verified' || checks.length!==criteria.length || checks.some(c=>c.verified!==true))
      return report('failed','SKILL_RECIPE_ACCEPTANCE_FAILED');
    // Interaction acceptance is historical by design in the Scene API. A skill
    // execution can only claim a receipt produced by one of its own fresh jobs.
    if (checks.some(check=>check.kind==='interaction-verified' && !steps.some(s=>
      s.jobId===check.evidence?.commandId && s.target===check.targetId &&
      s.name.toUpperCase()===check.expected && (!check.partName || s.partName===check.partName))))
      return report('failed','SKILL_RECIPE_STALE_EVIDENCE');
    return report('succeeded');
  } catch (error) {
    return report('failed',error.code || 'SKILL_RECIPE_ACCEPTANCE_FAILED');
  }
}

/** Register only after the trusted publisher admitted the exact recipe version. */
export function registerSkillRecipe(registry, compiled, {
  scene, resolveActor, authorize, waitJob, requirePhysics = false
} = {}) {
  assertCompiled(compiled);
  if (typeof resolveActor !== 'function' || typeof authorize !== 'function')
    throw fail('SKILL_RECIPE_AUTHORIZATION_REQUIRED');
  const {recipe} = compiled;
  registry.register({
    name:recipe.id, version:recipe.version, description:recipe.description,
    permissions:['world.write','physics.read','spatial.read'], mutates:true,
    manualMutation:true, batchable:false, required:['bindings'],
    properties:{ bindings:{type:'object',properties:Object.fromEntries(recipe.slots.map(s=>[s,{type:'string',minLength:1,maxLength:256}])),
      required:recipe.slots,additionalProperties:false} },
    handler:({bindings},{context}) => runSkillRecipe(scene,compiled,{
      actor:resolveActor(context), bindings, authorize:request=>authorize({...request,context}),
      waitJob, signal:context.signal, requirePhysics
    })
  });
  const entry = registry.get(recipe.id);
  return () => { if (registry.get(recipe.id) === entry) registry.unregister(recipe.id); };
}
