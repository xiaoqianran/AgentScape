import { setImmediate } from 'node:timers/promises';
import { A, B, END, createServicePassage } from '../../examples/service-passage/world.js';

const maxSteps = 3000;
const order = [A, B];
const now = () => performance.now();
const elapsed = start => Number((now() - start).toFixed(3));

export async function runServicePassageBenchmark(source) {
  const started = now();
  const fixture = await createServicePassage({ traffic: true });
  const setupMs = elapsed(started);
  const { scene, world } = fixture.host;
  let report;
  try {
    const initial = fixture.proof();
    const requests = order.map(actor => ({ action: 'navigate_route', actor, positions: [[0, 0, 0], END[actor]] }));
    const actionStarted = now();
    const initialTick = world.simulation.tick;
    const jobs = requests.map(request => scene.interactActor(request));
    let waitingTicks = 0;
    for (let step = 0; step < maxSteps && jobs.some(({ id }) => scene.getJob(id).status === 'running'); step++) {
      scene.step();
      if (fixture.telemetry().movement.some(item => item.phase === 'waiting-passage')) waitingTicks++;
      if (step % 12 === 0) await setImmediate();
      else await Promise.resolve();
    }
    const actionsMs = elapsed(actionStarted);
    const simulationSteps = world.simulation.tick - initialTick;
    const actions = jobs.map(({ id }, index) => {
      const job = scene.getJob(id);
      const value = job.result?.value;
      const verified = job.status === 'succeeded' && value?.verified === true;
      return {
        ...requests[index], status: job.status, verified,
        reason: verified ? null : (job.status === 'running' ? 'STEP_BUDGET_EXHAUSTED'
          : value?.reason ?? job.error?.code ?? 'ACTION_UNVERIFIED'),
        completedLegs: value?.completedLegs ?? 0,
        legs: value?.legs ?? [],
      };
    });
    const judgeStarted = now();
    const proof = fixture.proof();
    const scenarioChecks = [
      { id: 'empty-control-rejected', verified: initial.status === 'world-incomplete' },
      { id: 'passage-yield-observed', verified: waitingTicks > 10 },
    ];
    const checks = [...proof.checks, ...scenarioChecks];
    const verifiedActions = actions.filter(item => item.verified).length;
    report = {
      schema: 'agentscape.bench-scripted-result', schemaVersion: 1,
      scenario: 'service-passage-head-on', scenarioVersion: 1, seed: 0,
      randomization: 'none: fixed authored world and north-first submission order', source,
      runtime: { node: process.version, platform: process.platform, arch: process.arch, backend: world.physics.backend.identity },
      controller: 'scripted', model: null, externalCalls: 0, mcpToolCalls: 0,
      manualInterventions: 0, cost: { currency: 'USD', model: 0, machine: null },
      stepBudget: maxSteps, simulationSteps, waitingTicks,
      timingMs: { setup: setupMs, actions: actionsMs, judge: elapsed(judgeStarted) },
      operationCounts: { attempted: actions.length, verified: verifiedActions, unverified: actions.length - verifiedActions },
      passed: verifiedActions === actions.length && checks.every(check => check.verified === true),
      checks, initialWorldStatus: initial.status, actions, proof,
    };
  } finally {
    fixture.close();
  }
  report.timingMs.total = elapsed(started);
  return report;
}
