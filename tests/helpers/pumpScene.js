import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

/**
 * Advance deterministic simulation, not wall-clock time.
 * A bounded step budget detects stalled jobs independently of machine load.
 * Keep microtask checkpoints and periodically yield to Node's event loop.
 */
export async function pumpScene(scene, promise, { maxSteps, onTick = () => {} }) {
  let outcome;
  Promise.resolve(promise).then(
    value => { outcome = { ok: true, value }; },
    error => { outcome = { ok: false, error }; }
  );
  const started = performance.now();
  for (let step = 0; step < maxSteps && !outcome; step++) {
    scene.step();
    onTick();
    if (step % 12 === 0) await yieldToEventLoop();
    else await Promise.resolve();
  }
  if (!outcome) {
    throw new Error(`Simulation did not settle within ${maxSteps} steps (${Math.round(performance.now() - started)} ms)`);
  }
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}
