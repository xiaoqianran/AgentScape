import { it, expect } from 'vitest';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { pumpScene } from '../helpers/pumpScene.js';

it('advances simulation and allows asynchronous completion without exhausting the step budget', async () => {
  let steps = 0, ticks = 0, complete;
  const pending = new Promise(resolve => { complete = resolve; });
  const scene = { step() { if (++steps === 25) complete('finished'); } };
  expect(await pumpScene(scene, pending, { maxSteps: 100, onTick: () => ticks++ })).toBe('finished');
  expect(steps).toBe(25);
  expect(ticks).toBe(25);
});

it('yields to the event loop and preserves rejected outcomes', async () => {
  const scene = { step() {} };
  expect(await pumpScene(scene, yieldToEventLoop('ready'), { maxSteps: 100 })).toBe('ready');
  const error = new Error('simulation failed');
  await expect(pumpScene(scene, Promise.reject(error), { maxSteps: 100 })).rejects.toBe(error);
});

it('fails deterministically at the step budget rather than waiting for the runner timeout', async () => {
  let steps = 0;
  await expect(pumpScene({ step() { steps++; } }, new Promise(() => {}), { maxSteps: 25 }))
    .rejects.toThrow('Simulation did not settle within 25 steps');
  expect(steps).toBe(25);
});
