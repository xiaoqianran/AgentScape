// Run with node dev/benchmarks/actor-movement.mjs. No network, renderer or model credentials.
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createParallelDepot, A, B } from '../../examples/parallel-depot/world.js';

const west = z => [-4, 0, z];
const gap = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const round = n => Number(n.toFixed(5));
const controls = new Map();
const samples = [];

async function run({at, via, peer, onlyB, every = 0, jitter = false, moving = false}) {
  const fixture = await createParallelDepot();
  const {scene, world} = fixture.host;
  const position = id => world.physics.getPosition(id);
  const committed = job => scene.getJob(job.id).status !== 'running';
  const jobs = [];
  try {
    // Keep initial navigation construction out of the turn latency measurement.
    await world.navigation.ensureCurrent();
    let searches = 0;
    const findPath = world.navigation.findPath.bind(world.navigation);
    world.navigation.findPath = (start, end, ...args) => {
      if (start[0] < 0) searches++;
      return findPath(start, end, ...args);
    };
    const arrivals = [];
    world.events.on('locomotion.arrived', e => { if (e.id === A) arrivals.push(e.target); });
    const history = world.history.undoStack.length;
    let requested = west(moving ? .4 : -1.6);
    const a = onlyB ? null : scene.startActorMovement({actor:A, position:requested});
    if (a) jobs.push(a);
    const b = peer == null ? null : scene.interactActor({actor:B, action:'navigate', position:[4,0,peer]});
    if (b) jobs.push(b);
    let tick = 0, minimum, turnZ, brake, reversed, closed, ticket, zAt100;
    while (tick < 500 && jobs.some(j => !committed(j))) {
      if (at && tick === at) {
        turnZ = minimum = position(A)[2];
        requested = west(4.4);
        assert.equal(a.read().phase, 'moving');
        if (b) assert.equal(world.locomotion.status(B).status, 'moving');
        if (via === 'choice') {
          ticket = a.offer({destinations:[{id:'return', label:'Return to bay', position:requested}]});
          assert.equal(ticket.submit('return').status, 'queued');
        } else assert.equal(a.redirect({expectedRevision:0, position:requested}).status, 'accepted');
      } else if (every && tick && (tick % every === 0 || (moving && tick === 100))) {
        requested = moving ? west(.4 - 2 * Math.min(1, tick / 100))
          : west(-1.6 + (jitter ? .02 * Math.sin(.05 * tick) : 0));
        const result = a.redirect({expectedRevision:a.read().revision, position:requested});
        assert.equal(result.status, jitter || (moving && tick <= 100) ? 'accepted' : 'kept');
      }
      const previous = position(A)[2];
      scene.step();
      tick++;
      await setImmediate();
      if (tick === 100) zAt100 = round(position(A)[2]);
      if (a && a.read().phase === 'closed') closed ??= tick;
      if (at && tick > at) {
        const z = position(A)[2];
        if (z >= previous - .0001) brake ??= tick - at;
        minimum = Math.min(minimum, z);
        if (z > minimum + .01) reversed ??= tick - at;
      }
    }
    for (const job of jobs) {
      const receipt = scene.getJob(job.id);
      assert.equal(receipt.status, 'succeeded');
      assert.equal(receipt.result.verification.status, 'verified');
    }
    assert.equal(world.history.undoStack.length, history + 1);
    if (onlyB) return position(B);
    const final = scene.getJob(a.id).result.value;
    assert.deepEqual(final.target, requested);
    assert.equal(final.targetReached, true);
    assert.deepEqual(arrivals, [requested]);
    if (!at) {
      if (moving) {
        assert.ok(zAt100 < .2);
        assert.deepEqual(requested, west(-1.6));
      } else assert.equal(searches, 1);
      assert.ok(tick <= 160);
      return {hz:every ? 60 / every : 0, jitter, moving, tick, searches, zAt100, error:final.targetError.horizontal};
    }
    assert.equal(final.revision, 1);
    assert.deepEqual(final.superseded, [{revision:0, target:west(-1.6)}]);
    if (ticket) assert.equal(ticket.status(), 'accepted');
    assert.ok(brake <= 2 && reversed > 0);
    const deltaB = b ? gap(position(B), controls.get(peer)) : 0;
    assert.ok(deltaB <= .08);
    return {at, via, peer, brake, overrun:round(turnZ - minimum), reversed, closed, committed:tick, deltaB:round(deltaB)};
  } finally {
    for (const job of jobs) if (!committed(job)) scene.cancelJob(job.id);
    await Promise.all(jobs.map(job => scene.waitJob(job.id)));
    fixture.close();
  }
}

for (const peer of [1, -1.6]) controls.set(peer, await run({peer, onlyB:true}));
for (const at of [10, 30, 60]) {
  for (const via of ['direct', 'choice']) {
    const solo = await run({at, via, peer:null});
    samples.push(solo);
    for (const peer of controls.keys()) {
      const pair = await run({at, via, peer});
      assert.ok(pair.reversed <= solo.reversed + 2);
      samples.push(pair);
    }
  }
}
const repeated = [await run({})];
for (const every of [30,12,6,1]) {
  for (const jitter of [false,true]) repeated.push(await run({every, jitter}));
  repeated.push(await run({every, moving:true}));
}
console.log(JSON.stringify({controls:Object.fromEntries(controls), samples, repeated}, null, 2));
