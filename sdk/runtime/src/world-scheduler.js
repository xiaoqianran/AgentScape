// Local, opt-in ownership of the turn order; the runtime still owns all world state.
const lanes = new WeakMap();
const failure = (code, details) => Object.assign(new Error(code), {code}, details);

function assertAvailable(world) {
  if (world.disposed) throw failure('WORLD_RUNTIME_DISPOSED');
  if (world.faultCode) throw failure('PROJECT_RUNTIME_QUARANTINED', {cause:world.faultCode});
  if (!world.ready) throw failure('WORLD_RUNTIME_NOT_READY');
  if (world.writesFrozen || world.mutationOwner || world.history?.suspended || world.history?.pending)
    throw failure('WORLD_MUTATION_BUSY');
}

export function getWorldScheduler(world) {
  if (lanes.has(world)) return lanes.get(world).lane;

  const waiting = new Map();
  // A blocked owner may never return. Queued jobs have not begun and own no state.
  if (!world.disposed) world.events.on('world.disposing', () => {
    for (const cancel of waiting.values()) cancel(failure('WORLD_RUNTIME_DISPOSED'));
  });
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    try {
      for (const job of waiting.keys()) {
        waiting.delete(job);
        await job();
      }
    } finally { running = false; }
  }
  function schedule(operation, signal) {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      if (world.disposed) throw failure('WORLD_RUNTIME_DISPOSED');
      const cancel = reason => {
        waiting.delete(job);
        signal?.removeEventListener('abort', abort);
        reject(reason);
      };
      const abort = () => cancel(signal.reason);
      const job = async () => {
        signal?.removeEventListener('abort', abort);
        try { assertAvailable(world); resolve(await operation()); }
        catch (error) { reject(error); }
      };
      waiting.set(job, cancel);
      signal?.addEventListener('abort', abort, {once:true});
      void drain();
    });
  }

  const lane = Object.freeze({
    observe({signal} = {}) {
      return schedule(() => ({revision:world.revision, tick:world.simulation.tick, snapshot:world.snapshot()}), signal);
    },
    step({signal} = {}) {
      return schedule(() => world.simulation.step(), signal);
    },
    mutate(label, change, {expectedRevision, signal} = {}) {
      return schedule(() => {
        if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
          throw failure('REVISION_REQUIRED');
        if (expectedRevision !== world.revision)
          throw failure('REVISION_CONFLICT', {expectedRevision, actualRevision:world.revision});
        return world.mutate(label, async () => {
          const result = await change();
          signal?.throwIfAborted(); // The existing mutation, not the queue, controls rollback.
          return result;
        });
      }, signal);
    },
  });
  lanes.set(world, {lane, schedule});
  return lane;
}

// Internal trusted host composition, deliberately not part of the public SDK exports.
// A SceneFacade job owns its mutation and may need fixed steps to finish. Do not
// wrap it in another mutate(), or queue its own ticks behind it. No rollback implied.
export function runWorldTurn(world, operation, signal) {
  getWorldScheduler(world);
  return lanes.get(world).schedule(operation, signal);
}
