import { expect, it, vi } from 'vitest';
import { openScene } from '../../application/scene/SceneFacade.js';
import { compileSkillRecipe, runSkillRecipe } from '../../application/skills/SkillRecipe.js';
import {
  approveSkillRecipeTrials, createIsolatedSkillTrialFactory,
  evaluateSkillRecipeTrials, proposeSkillCandidate
} from '../../application/skills/SkillRecipeTrials.js';
import { observatoryCandidate, observatoryCriteria } from '../../examples/evolution/observatoryInstrument.mjs';

const cases = [
  { id: 'north_bench', actorPosition: [0,0,2] },
  { id: 'east_bench', actorPosition: [1,0,2], offset: [3,0,0] }
];
const createTrial = createIsolatedSkillTrialFactory({ allowedEnvironments: ['monument-hall'] });
const problem = { id: 'demonstrate_azimuth', summary: 'Create a reusable way to aim and reset a calibrated physical indicator.' };
const capabilities = [{ source: 'asset', name: 'open' }, { source: 'asset', name: 'close' }];

it('takes an authored data candidate through two independent real physics worlds and leaves it pending approval', async () => {
  const observed = [];
  const provide = vi.fn(({ problem: input, signal }) => {
    expect(input).toEqual(problem);
    expect(signal.aborted).toBe(false);
    return JSON.stringify(observatoryCandidate);
  });
  const report = await proposeSkillCandidate({
    problem, capabilities, provider: { kind: 'synthetic', id: 'candidate_fixture', propose: provide },
    criteria: observatoryCriteria, cases, async openTrial(input) {
      const trial = await createTrial(input);
      observed.push(trial.scene);
      return trial;
    }
  });
  expect(provide).toHaveBeenCalledTimes(1);
  expect(report, JSON.stringify(report)).toMatchObject({
    status: 'awaiting-approval', provenance: { problemId: problem.id, provider: { kind: 'synthetic' } }
  });
  expect(report.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(report.candidateDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(observed[0]).not.toBe(observed[1]);
  expect(observed.map(scene => scene.getLifecycleState())).toEqual(['closed','closed']);
  expect(report.trials.map(item => item.steps.map(step => step.name))).toEqual([['open','close'],['open','close']]);
  expect(report.trials.every(item => item.steps.every(step => step.outcome.physicsVerified === true))).toBe(true);
  expect(report.trials[0].steps[0].target).not.toEqual(report.trials[1].steps[0].target);
  expect(report.trials.every(item => item.checks.some(check => check.verified && check.source === 'physical-articulation'))).toBe(true);
  const approved = await approveSkillRecipeTrials(report, { expectedDigest: report.digest, authorize: () => true });
  expect(approved.recipe.id).toEqual(observatoryCandidate.recipe.id);
}, 35_000);

it('rejects an unavailable holdout and never makes its rejected report publishable', async () => {
  const report = await evaluateSkillRecipeTrials({
    candidate: observatoryCandidate, criteria: observatoryCriteria, cases,
    async openTrial(input) {
      const trial = await createTrial(input);
      return input.testCase.id === cases[1].id ? { ...trial, authorize: () => false } : trial;
    }
  });
  expect(report.status, JSON.stringify(report)).toBe('rejected');
  expect(report.trials.map(item => [item.passed, item.reason])).toEqual([
    [true, null], [false, 'SKILL_RECIPE_FORBIDDEN']
  ]);
  await expect(approveSkillRecipeTrials(report, { expectedDigest: report.digest, authorize: () => true }))
    .rejects.toMatchObject({ code: 'SKILL_TRIAL_PROOF_REQUIRED' });
}, 35_000);

it('rejects a holdout whose postcondition was already verified before the candidate run', async () => {
  const compiled = compileSkillRecipe(observatoryCandidate.recipe, observatoryCriteria);
  const report = await evaluateSkillRecipeTrials({
    candidate: observatoryCandidate, criteria: observatoryCriteria, cases, async openTrial(input) {
      const trial = await createTrial(input);
      if (input.testCase.id === cases[1].id) {
        // The trusted test fixture intentionally preloads a real proof, rather
        // than inventing a status or moving any object with an editor shortcut.
        const warm = await runSkillRecipe(trial.scene, compiled, { ...trial, requirePhysics: true });
        expect(warm.status, JSON.stringify(warm)).toBe('succeeded');
      }
      return trial;
    }
  });
  expect(report.status).toBe('rejected');
  expect(report.trials[1]).toMatchObject({ passed: false, reason: 'SKILL_TRIAL_BASELINE_SATISFIED', steps: [] });
}, 35_000);

it('rejects a non-trial scene without reading, mutating or disposing it', async () => {
  const scene = await openScene({ project: {
    schema:'agentscape.scene-project', schemaVersion:1, name:'Formal world sentinel',
    environment:{type:'builtin',id:'monument-hall'}, objects:[]
  } });
  try {
    const revision = scene.getRevision();
    const close = vi.fn();
    const report = await evaluateSkillRecipeTrials({
      candidate: observatoryCandidate, criteria: observatoryCriteria, cases,
      openTrial: () => ({ scene, close, authorize: () => true })
    });
    expect(report.trials.map(item => item.reason)).toEqual(Array(2).fill('SKILL_TRIAL_ISOLATION_REQUIRED'));
    expect(scene.getRevision()).toBe(revision);
    expect(scene.getLifecycleState()).toBe('ready');
    expect(close).not.toHaveBeenCalled();
  } finally { scene.close(); }
});

it('retires and disposes real worlds when the physical step budget runs out', async () => {
  const budgeted = createIsolatedSkillTrialFactory({ allowedEnvironments:['monument-hall'], maxSteps:1 });
  const opened = [];
  const report = await evaluateSkillRecipeTrials({
    candidate: observatoryCandidate, criteria: observatoryCriteria, cases, async openTrial(input) {
      const trial = await budgeted(input);
      opened.push(trial.scene);
      return trial;
    }
  });
  expect(report.status).toBe('rejected');
  expect(report.trials.every(item => item.reason === 'SKILL_RECIPE_JOB_UNCERTAIN')).toBe(true);
  expect(opened.map(scene => scene.getLifecycleState())).toEqual(['closed','closed']);
}, 15_000);

it('fails closed before loading a trial on an invented success, code payload, or ungranted requested capability', async () => {
  const openTrial = vi.fn();
  for (const candidate of [
    { ...observatoryCandidate, status: 'awaiting-approval', digest: '0'.repeat(64) },
    { ...observatoryCandidate, world: { ...observatoryCandidate.world, source: 'export const verified=true' } },
    { ...observatoryCandidate, world: { ...observatoryCandidate.world, models: [{ id:'instrument', asset:'https://example.invalid/test.glb' }] } }
  ]) {
    await expect(proposeSkillCandidate({
      problem, capabilities, provider: { kind: 'synthetic', id: 'invalid_fixture', propose: () => candidate },
      criteria: observatoryCriteria, cases, openTrial
    })).resolves.toMatchObject({ status: 'rejected', reason: 'SKILL_CANDIDATE_INVALID' });
  }
  await expect(proposeSkillCandidate({
    problem, capabilities: capabilities.slice(0,1),
    provider: { kind: 'synthetic', id: 'invalid_fixture', propose: () => observatoryCandidate },
    criteria: observatoryCriteria, cases, openTrial
  })).resolves.toMatchObject({ status:'rejected', reason:'SKILL_PROPOSAL_CAPABILITY_DENIED' });
  expect(openTrial).not.toHaveBeenCalled();
});

it('never retries a provider or opens a trial after proposal timeout', async () => {
  const openTrial = vi.fn();
  let providerSignal;
  const provider = vi.fn(({signal}) => {
    providerSignal = signal;
    return new Promise(resolve => setTimeout(() => resolve(observatoryCandidate), 50));
  });
  const result = await proposeSkillCandidate({
    problem, capabilities, provider: { kind:'synthetic', id:'slow_fixture', propose:provider },
    timeoutMs: 5, criteria: observatoryCriteria, cases, openTrial
  });
  expect(result).toMatchObject({ status: 'provider-failed', reason: 'SKILL_PROPOSAL_TIMEOUT' });
  expect(providerSignal.aborted).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 55));
  expect(openTrial).not.toHaveBeenCalled();
  expect(provider).toHaveBeenCalledTimes(1);
});
