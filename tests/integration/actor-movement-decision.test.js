import { setImmediate } from 'node:timers/promises';
import { expect, test, vi } from 'vitest';
import { createParallelDepot, A } from '../../examples/parallel-depot/world.js';
import { startMovementTrial, inbound, outbound } from '../../examples/parallel-depot/movement-trial.js';

const home = [-4, 0, 4.4];
const options = () => ({
  destinations:[{id:'home', label:'Return to the loading bay', position:[...home]}],
  validForTicks:3, timeoutMs:5000
});

async function withWalk(run) {
  const f = await createParallelDepot();
  const {scene, world} = f.host;
  const timeline = scene.native.timeline;
  timeline.schedule(timeline.tick + 1, {kind:'sound', source:'west-rack', category:'test', radius:12, ticks:120});
  const move = scene.startActorMovement({actor:A, position:[-4, 0, -1.6]});
  try {
    for (let i = 0; i < 60 && move.read().phase !== 'moving'; i++) {
      scene.step();
      await setImmediate();
    }
    expect(move.read().phase).toBe('moving');
    await run(move, world, scene);
  } finally {
    vi.restoreAllMocks();
    scene.cancelJob(move.id);
    await scene.waitJob(move.id);
    f.close();
  }
}

test('decision readers share an actor observation. Only an offered ID can change the next fixed step', () =>
  withWalk(async (move, world, scene) => {
    const observe = vi.spyOn(world.queries, 'observeAgents');
    const sound = vi.fn();
    world.events.on('perception.sound', sound);
    const old = move.offer(options());
    const nextOptions = options();
    const decision = move.offer(nextOptions);
    nextOptions.destinations[0].position[2] = -5;
    expect(old.submit('home').status).toBe('stale');
    const a = decision.read(), b = decision.read();
    expect(observe).toHaveBeenCalledTimes(1);
    expect(sound).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledWith([A], {view:'actor'});
    expect(a.observation).toMatchObject({actorId:A, view:'actor', tick:world.simulation.tick});
    expect(a.choices.map(c => c.id)).toEqual(['keep','stop','home']);
    expect(a.choices[2]).not.toHaveProperty('position');
    a.observation.origin[2] = 10;
    a.choices[2].id = 'forged';
    expect(b).toEqual(decision.read());
    expect(decision.submit('forged').status).toBe('invalid');
    expect(decision.submit({id:'home', position:home}).status).toBe('invalid');
    expect(decision.submit('home').status).toBe('queued');
    expect(decision.submit('stop').status).toBe('used');
    expect(move.read().revision).toBe(0);
    scene.step();
    expect(decision.status()).toBe('accepted');
    expect(move.read()).toMatchObject({revision:1, target:home});
    await setImmediate();
    expect(world.locomotion.status(A)).toMatchObject({target:home, revision:1});
    const second = move.offer(options());
    expect(observe).toHaveBeenCalledTimes(2);
    expect(second.submit('keep').status).toBe('queued');
    scene.step();
    expect(second.status()).toBe('kept');
    expect(move.read().revision).toBe(1);
  }));

test('deadlines, a pause/resume and a player correction invalidate even queued decisions', () =>
  withWalk(async (move, world, scene) => {
    const slow = move.offer(options());
    for (let i = 0; i < 3; i++) scene.step();
    expect(slow.submit('home').status).toBe('expired');
    const now = performance.now();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(now);
    const delayed = move.offer({...options(), timeoutMs:100});
    expect(delayed.submit('home').status).toBe('queued');
    clock.mockReturnValue(now + 101);
    scene.step();
    expect(delayed.status()).toBe('expired');
    clock.mockRestore();
    const paused = move.offer(options());
    paused.submit('home');
    world.simulation.pause();
    world.simulation.play();
    scene.step();
    expect(paused.status()).toBe('expired');
    expect(move.read().revision).toBe(0);
    const override = move.offer(options());
    override.submit('stop');
    move.redirect({expectedRevision:0, position:[-4,0,2]});
    scene.step();
    expect(override.status()).toBe('stale');
    expect(move.read().target).toEqual([-4,0,2]);
    const handed = move.offer(options());
    handed.submit('home');
    const next = move.handoff();
    scene.step();
    expect(handed.status()).toBe('closed');
    expect(next.read().revision).toBe(1);
    const stop = next.offer(options());
    stop.submit('stop');
    scene.step();
    expect(stop.status()).toBe('cancelled');
    expect(next.read().phase).toBe('closed');
    expect((await scene.waitJob(move.id)).status).toBe('cancelled');
  }));

test('reserved or duplicate choices are rejected. A model can abstain without interrupting motion', () =>
  withWalk(async (move, world, scene) => {
    const {destinations} = options();
    expect(() => move.offer({destinations:[...destinations, ...destinations]})).toThrow();
    expect(() => move.offer({destinations:[{...destinations[0], id:'stop'}]})).toThrow();
    expect(() => move.offer({...options(), view:'diagnostic'})).toThrow();
    const request = move.offer(options());
    expect(request.submit(null)).toEqual({status:'abstained'});
    scene.step();
    expect(move.read()).toMatchObject({phase:'moving', revision:0});
    expect(world.locomotion.isBusy(A)).toBe(true);
  }));

test('a decision made between catch-up substeps applies before steering the next substep', () =>
  withWalk(async (move, world) => {
    const sim = world.simulation, revisions = [];
    let request;
    const unsubscribe = sim.subscribeStep(() => {
      revisions.push(move.read().revision);
      if (revisions.length === 1) {
        request = move.offer({...options(), validForTicks:1});
        request.submit('home');
      }
    });
    try {
      sim.play();
      sim.pump(1000);
      expect(sim.pump(1050)).toBe(3);
      expect(revisions).toEqual([0,1,1]);
      expect(request.status()).toBe('accepted');
    } finally { unsubscribe(); }
  }));

test.each([
  ['hears the recall', {recallAt:30}, inbound, 30],
  ['hears no recall', {recallAt:null}, outbound, null],
  ['abstains despite the recall', {recallAt:10, select:async () => null}, outbound, 10]
])('the depot selector %s', async (_, options, target, heardAt) => {
  const f = await createParallelDepot();
  const {scene} = f.host;
  const run = startMovementTrial(scene, options);
  try {
    for (let i = 0; i < 400 && scene.getLifecycleState() === 'executing'; i++) {
      scene.step();
      await setImmediate();
    }
    expect(scene.getLifecycleState()).toBe('ready');
    const [a,b] = await run.done;
    expect(a).toMatchObject({status:'succeeded', result:{value:{target, targetReached:true}}});
    expect(b.status).toBe('succeeded');
    expect(run.read()).toMatchObject({heardAt, turnedAt:target === inbound ? 31 : null});
  } finally {
    run.dispose();
    await run.done;
    f.close();
  }
}, 30000);
