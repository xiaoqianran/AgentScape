import * as z from 'zod/v4';
import { assetDigest, canonicalAssetJson } from '../../modules/asset/model/AssetInputContracts.js';
import { sceneAgentModelSchema, openScene } from '../scene/SceneFacade.js';
import { managedHostWorld } from '../scene/ManagedHostBindings.js';
import { sceneObjectIdSchema, sceneProjectSchema, sceneVector3Schema } from '../scene/SceneProject.js';
import { compileSkillRecipe, inspectSkillRecipeCriteria, runSkillRecipe } from './SkillRecipe.js';

const fail = code => Object.assign(new Error(code), { code });
const id = sceneObjectIdSchema;
const encoder = new TextEncoder();
const proof = new WeakMap();
const validCandidates = new WeakSet();
const freshTrials = new WeakMap();
const MAX_DOCUMENT_BYTES = 128 * 1024;
const candidateSchema = z.strictObject({
  schema: z.literal('agentscape.skill-candidate'),
  schemaVersion: z.literal(1),
  recipe: z.unknown(),
  world: z.strictObject({
    name: z.string().trim().min(1).max(100),
    environment: sceneProjectSchema.shape.environment,
    models: z.array(sceneAgentModelSchema).min(1).max(12)
  })
});
const trialCaseSchema = z.strictObject({
  id,
  offset: sceneVector3Schema.default(() => [0, 0, 0]),
  actorPosition: sceneVector3Schema.default(() => [0, 0, 0]),
  expected: z.enum(['verified', 'blocked']).default('verified'),
  reason: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/).optional()
}).refine(item => item.expected === 'blocked' ? Boolean(item.reason) : !item.reason);
const problemSchema = z.strictObject({ id, summary: z.string().trim().min(1).max(2000) });
const providerSchema = z.strictObject({ kind: z.enum(['synthetic', 'rule', 'llm']), id });
const capabilitySchema = z.strictObject({
  source: z.string().min(1).max(40),
  name: z.string().min(1).max(80),
  description: z.string().max(240).optional()
});

const freeze = value => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};

function boundedJson(input) {
  // Host adapters may return parsed JSON or raw text, never executable objects.
  if (typeof input === 'string') {
    if (encoder.encode(input).byteLength > MAX_DOCUMENT_BYTES) throw fail('SKILL_CANDIDATE_LIMIT');
    try { input = JSON.parse(input); } catch { throw fail('SKILL_CANDIDATE_INVALID'); }
  }
  let count = 0, bytes = 0;
  function visit(value, depth) {
    if (++count > 16_384 || depth > 24) throw fail('SKILL_CANDIDATE_LIMIT');
    if (typeof value === 'string') bytes += encoder.encode(value).byteLength;
    if (bytes > MAX_DOCUMENT_BYTES) throw fail('SKILL_CANDIDATE_LIMIT');
    if (value === null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value)) return;
    if (typeof value !== 'object' || ![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(value)))
      throw fail('SKILL_CANDIDATE_INVALID');
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      if (Array.isArray(value) && key === 'length') continue;
      if (!descriptor.enumerable || !('value' in descriptor) || ['__proto__', 'constructor', 'prototype'].includes(key))
        throw fail('SKILL_CANDIDATE_INVALID');
      bytes += encoder.encode(key).byteLength;
      visit(descriptor.value, depth + 1);
    }
  }
  visit(input, 0);
  if (encoder.encode(JSON.stringify(input)).byteLength > MAX_DOCUMENT_BYTES) throw fail('SKILL_CANDIDATE_LIMIT');
  return structuredClone(input);
}

function compileCandidate(input, criteria) {
  const parsed = candidateSchema.safeParse(boundedJson(input));
  if (!parsed.success) throw fail('SKILL_CANDIDATE_INVALID');
  const { recipe, world } = parsed.data;
  const compiled = compileSkillRecipe(recipe, criteria);
  const ids = new Set(world.models.map(model => model.id));
  if (ids.size !== world.models.length || !compiled.recipe.slots.every(slot => ids.has(slot)))
    throw fail('SKILL_CANDIDATE_WORLD_BINDINGS');
  const candidate = freeze({ ...parsed.data, recipe: compiled.recipe });
  validCandidates.add(candidate);
  return { candidate, compiled };
}

const digest = value => assetDigest(encoder.encode(canonicalAssetJson(value)));
const auditJson = value => JSON.parse(JSON.stringify(value));
const errorCode = (error, fallback) => typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(error.code)
  ? error.code : fallback;
const successful = result => result.status === 'succeeded' && result.verification?.status === 'verified'
  && result.outcome?.verified === true;

/** Test setup and checks are supplied by the host, never by the candidate or proposing provider. */
export async function evaluateSkillRecipeTrials({ candidate: input, criteria, cases, openTrial, signal, provenance = null }) {
  const { candidate, compiled } = compileCandidate(input, criteria);
  const testCases = z.array(trialCaseSchema).min(2).max(8).parse(cases);
  const positives = testCases.filter(item => item.expected === 'verified');
  const layout = item => canonicalAssetJson([item.offset, item.actorPosition]);
  if (new Set(testCases.map(item => item.id)).size !== testCases.length
    || new Set(positives.map(layout)).size < 2 || typeof openTrial !== 'function')
    throw fail('SKILL_TRIAL_CASES_INVALID');
  const candidateDigest = await digest(candidate);
  const verifiedBindings = new Set(), trials = [];
  for (const testCase of testCases) {
    if (signal?.aborted) break;
    let owned, observed;
    try {
      const trial = await openTrial({ testCase: freeze(testCase), candidate, signal });
      const fresh = freshTrials.get(trial?.scene);
      if (!fresh || fresh.candidate !== candidate || fresh.testCase !== testCase)
        throw fail('SKILL_TRIAL_ISOLATION_REQUIRED');
      owned = fresh;
      freshTrials.delete(trial.scene);
      if (typeof trial.authorize !== 'function') throw fail('SKILL_TRIAL_ISOLATION_REQUIRED');
      const bindingKey = canonicalAssetJson(compiled.recipe.slots.map(slot => owned.bindings[slot]));
      if (testCase.expected === 'verified' && verifiedBindings.has(bindingKey))
        throw fail('SKILL_TRIAL_BINDINGS_REUSED');
      if (testCase.expected === 'verified') verifiedBindings.add(bindingKey);
      const authorize = request => owned.authorize(request) && trial.authorize(request) === true;
      let baseline = [];
      if (Object.values(owned.bindings).every(target => authorize({ actor: owned.actor, target, request: null }))) {
        baseline = inspectSkillRecipeCriteria(trial.scene, compiled, owned.bindings).value?.checks ?? [];
        if (!baseline.some(check => check.verified === false &&
          ['interaction-verified', 'relation-exists', 'state-equals'].includes(check.kind)))
          throw fail('SKILL_TRIAL_BASELINE_SATISFIED');
      }
      const result = await runSkillRecipe(trial.scene, compiled, {
        actor: owned.actor, bindings: owned.bindings, authorize, waitJob: owned.waitJob, signal, requirePhysics: true
      });
      const lastStep = result.value?.steps?.at(-1);
      const reason = lastStep?.evidence?.reason ?? lastStep?.diagnostics?.[0]?.code
        ?? result.value?.reason ?? result.diagnostics?.[0]?.code ?? null;
      observed = {
        passed: testCase.expected === 'verified' ? successful(result)
          : result.status === 'failed' && reason === testCase.reason,
        status: result.status, reason, baseline: auditJson(baseline),
        steps: auditJson(result.value?.steps ?? []),
        checks: auditJson(result.verification?.evidence?.checks ?? [])
      };
    } catch (error) {
      observed = { passed: false, status: 'failed', reason: errorCode(error, 'SKILL_TRIAL_FAILED'),
        baseline: [], steps: [], checks: [],
        ...(error?.code==='SKILL_TRIAL_LAYOUT_PENETRATION'?{layout:structuredClone(error.layout)}:{}) };
    } finally {
      // Only the private factory owns cleanup; an adapter cannot substitute it.
      if (owned) {
        try { owned.close(); } catch { observed = { ...observed, passed: false, reason: 'SKILL_TRIAL_DISPOSE_FAILED' }; }
      }
    }
    trials.push({ case: testCase, ...observed });
  }
  const status = signal?.aborted ? 'cancelled'
    : trials.length === testCases.length && trials.every(item => item.passed) ? 'awaiting-approval' : 'rejected';
  const payload = {
    schema: 'agentscape.skill-trial-report', schemaVersion: 1, status, candidate, candidateDigest,
    criteria: compiled.criteria, provenance, trials
  };
  const report = freeze({ ...payload, digest: await digest(payload) });
  if (status === 'awaiting-approval') proof.set(report, compiled);
  return report;
}

/** Host-only operation. A serialized or copied report is audit data, never authority. */
export async function approveSkillRecipeTrials(report, { expectedDigest, authorize } = {}) {
  const compiled = proof.get(report);
  if (!compiled) throw fail('SKILL_TRIAL_PROOF_REQUIRED');
  if (expectedDigest !== report.digest) throw fail('SKILL_TRIAL_DIGEST_MISMATCH');
  if (typeof authorize !== 'function' || await authorize(report) !== true) throw fail('SKILL_TRIAL_APPROVAL_DENIED');
  return compiled;
}

/** A bounded problem trigger; at most one proposal call and no automatic approval or retry. */
export async function proposeSkillCandidate({
  problem, capabilities, provider, criteria, cases, openTrial, timeoutMs = 15_000, signal, adaptProposal
}) {
  const task = freeze(problemSchema.parse(problem));
  const options = freeze(z.array(capabilitySchema).min(1).max(24).parse(capabilities));
  const source = freeze(providerSchema.parse({ kind: provider?.kind, id: provider?.id }));
  const checkPlan = structuredClone({ criteria, cases });
  if (typeof provider?.propose !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000)
    throw fail('SKILL_PROPOSER_INVALID');
  const deadline = AbortSignal.timeout(timeoutMs);
  const callSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const provenance = { problemId: task.id, provider: source };
  const failed = (status, reason) => ({ status, reason, ...provenance });
  if (callSignal.aborted) return failed('cancelled', 'SKILL_PROPOSAL_CANCELLED');
  let candidate, stop;
  try {
    const aborted = new Promise((_, reject) => {
      stop = () => reject(fail(signal?.aborted ? 'SKILL_PROPOSAL_CANCELLED' : 'SKILL_PROPOSAL_TIMEOUT'));
      callSignal.addEventListener('abort', stop, { once: true });
    });
    const output = await Promise.race([aborted, Promise.resolve().then(() =>
      provider.propose({ problem: task, capabilities: options, signal: callSignal }))]);
    if (callSignal.aborted) return failed(signal?.aborted ? 'cancelled' : 'provider-failed',
      signal?.aborted ? 'SKILL_PROPOSAL_CANCELLED' : 'SKILL_PROPOSAL_TIMEOUT');
    candidate = output;
  } catch (error) {
    return failed(signal?.aborted ? 'cancelled' : 'provider-failed',
      signal?.aborted ? 'SKILL_PROPOSAL_CANCELLED' : deadline.aborted ? 'SKILL_PROPOSAL_TIMEOUT' : 'SKILL_PROPOSAL_FAILED');
  } finally { if (stop) callSignal.removeEventListener('abort', stop); }
  try {
    const input=adaptProposal ? await adaptProposal(boundedJson(candidate)) : candidate;
    const { compiled, candidate: checked } = compileCandidate(input, checkPlan.criteria);
    const allowed = new Set(options.map(item => canonicalAssetJson([item.source, item.name])));
    if (!compiled.recipe.steps.every(step => allowed.has(canonicalAssetJson([step.source, step.name]))))
      return failed('rejected', 'SKILL_PROPOSAL_CAPABILITY_DENIED');
    return await evaluateSkillRecipeTrials({ candidate: checked, ...checkPlan, openTrial, signal, provenance });
  } catch (error) {
    return failed('rejected', errorCode(error, 'SKILL_CANDIDATE_INVALID'));
  }
}

/** Generic standalone Rapier/Recast worlds with fresh stores; no live-world or file import API. */
// Check the actual colliders, including fixed/fixed pairs that don't need
// solver contact events. Five millimetres matches articulation verification.
// Same-object assembly and motion are still checked by the existing joints.
function verifyPhysicalLayout(physics,names){
  if(!physics.world||!physics.backend.hasCapability('collision'))throw fail('SKILL_TRIAL_LAYOUT_UNAVAILABLE');
  const depthTolerance=.005,layout=[],seen=new Set();
  physics.backend.syncSceneQueries(physics.world);
  objects: for(const [live,authored] of names){
    const entry=physics.entries.get(live);
    if(!entry?.body)throw fail('SKILL_TRIAL_LAYOUT_UNAVAILABLE');
    for(const [sourcePart,body] of [['$root',entry.body],...[...entry.parts].map(([name,part])=>[name,part.body])]){
      for(const collider of physics.backend.colliders(body)){
        for(const hit of physics.backend.penetrations(physics.world,collider)){
          const target=physics.provenanceOfCollider(hit.other);
          if(target?.kind==='object'&&target.objectId===live)continue;
          const depth=-hit.distance;
          if(!Number.isFinite(depth))throw fail('SKILL_TRIAL_LAYOUT_UNAVAILABLE');
          if(depth<=depthTolerance)continue;
          const other=target?.kind==='object'?names.get(target.objectId):target?.kind==='environment'?'$environment':'$unknown';
          if(!other)throw fail('SKILL_TRIAL_LAYOUT_UNAVAILABLE');
          const key=[authored,other].sort().join('|');
          if(seen.has(key))continue;
          seen.add(key);
          layout.push({object:authored,other,sourcePart,targetPart:target?.partName??null,depthM:depth,toleranceM:depthTolerance});
          if(layout.length>=8)break objects;
        }
      }
    }
  }
  if(layout.length)throw Object.assign(fail('SKILL_TRIAL_LAYOUT_PENETRATION'),{layout});
}

export function createIsolatedSkillTrialFactory({ allowedEnvironments, allowedBuiltins = [], maxSteps = 2400,
  verifyLayout=false,actorQuaternion } = {}) {
  const environments = new Set(allowedEnvironments);
  const builtins = new Set(allowedBuiltins);
  if (!environments.size || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 12_000)
    throw fail('SKILL_TRIAL_FACTORY_INVALID');
  return async ({ testCase, candidate, signal }) => {
    if (!validCandidates.has(candidate)) throw fail('SKILL_CANDIDATE_INVALID');
    if (signal?.aborted) throw fail('SKILL_TRIAL_CANCELLED');
    const { world } = candidate;
    if (!environments.has(world.environment.id)) throw fail('SKILL_TRIAL_ENVIRONMENT_DENIED');
    const namespace = ('trial_' + testCase.id).slice(0, 56);
    const actor = namespace + '_actor', bindings = {};
    const project = {
      schema: 'agentscape.scene-project', schemaVersion: 1,
      name: world.name, environment: world.environment,
      objects: [{ id: actor, asset: 'builtin://agent', level: 'physical', transform: { position: testCase.actorPosition,
        ...(actorQuaternion?{quaternion:actorQuaternion}:{}) } }]
    };
    const inline = [],names=new Map([[actor,'visitor']]);
    for (const [index, model] of world.models.entries()) {
      const target = namespace + '_m' + index;
      names.set(target,model.id);
      if (candidate.recipe.slots.includes(model.id)) bindings[model.id] = target;
      const position = (model.transform?.position || model.position || [0, 0, 0]).map((n, i) => n + testCase.offset[i]);
      const transform = { ...model.transform, position };
      if (typeof model.asset === 'string') {
        if (model.asset === 'builtin://agent' || !model.asset.startsWith('builtin://')
          || !builtins.has(model.asset.slice('builtin://'.length)))
          throw fail('SKILL_TRIAL_ASSET_DENIED');
        project.objects.push({ id: target, asset: model.asset, level: model.level || 'physical', transform });
      } else inline.push({ id: target, asset: model.asset, ...(model.level ? { level: model.level } : {}), transform });
    }
    const scene = await openScene({ project });
    const runtime = managedHostWorld(scene);
    const close = () => {
      if (scene.getLifecycleState() === 'executing') runtime.quarantine('SKILL_TRIAL_RETIRED');
      scene.close();
    };
    try {
      for (const model of inline) {
        if (signal?.aborted) throw fail('SKILL_TRIAL_CANCELLED');
        const placed = await scene.addModel(model, { signal });
        if (placed.status !== 'succeeded' || placed.admission?.status !== 'ready')
          throw fail('SKILL_TRIAL_ASSET_FAILED');
      }
      if(verifyLayout)verifyPhysicalLayout(runtime.physics,names);
      const targets = new Set(Object.values(bindings));
      const trial = Object.freeze({
        scene, actor, bindings: freeze(bindings),
        authorize: ({ actor: caller, target }) => caller === actor && targets.has(target),
        close,
        async waitJob({ job, signal: jobSignal }) {
          for (let tick = 0; tick < maxSteps; tick++) {
            if (scene.getJob(job.id).status !== 'running') return;
            if (jobSignal?.aborted) throw fail('SKILL_TRIAL_CANCELLED');
            scene.step();
            if (tick % 12 === 0) await new Promise(resolve => setTimeout(resolve, 0));
            else await Promise.resolve();
          }
          throw fail('SKILL_TRIAL_STEP_LIMIT');
        }
      });
      freshTrials.set(scene, { ...trial, candidate, testCase });
      return trial;
    } catch (error) { close(); throw error; }
  };
}
