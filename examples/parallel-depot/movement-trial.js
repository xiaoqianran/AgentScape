import { A, B } from './world.js';

export const outbound = [-4, 0, -1.6], inbound = [-4, 0, 4.4], east = [4, 0, -1.6];
const recall = 'west-recall';
const heardRecall = packet => packet.observation.sounds.some(sound => sound.category === recall);
const localRule = packet => heardRecall(packet) ? 'return' : 'keep';

// The scenario controls when the signal exists. The selector sees only the
// individual actor's perception and the choices offered for that observation.
export function startMovementTrial(scene, {recallAt = 30, select = localRule} = {}) {
  const {timeline} = scene.native;
  const start = timeline.tick;
  const unschedule = recallAt == null ? null : timeline.schedule(start + recallAt, {
    kind:'sound', source:'west-rack', category:recall, radius:12, ticks:60
  });
  let a, b;
  try {
    a = scene.startActorMovement({actor:A, position:outbound});
    b = scene.interactActor({actor:B, action:'navigate', position:east});
  } catch (error) {
    unschedule?.();
    a?.cancel();
    throw error;
  }
  const state = {steps:0, samples:0, revision:0, heardAt:null, turnedAt:null, stoppedAt:null, endedAt:null};
  let deciding = false;
  async function decide(ticket) {
    const packet = ticket.read();
    if (!packet) return;
    deciding = true;
    state.samples++;
    if (heardRecall(packet)) state.heardAt ??= state.steps;
    try {
      // Inference never runs in a physics callback or receives the movement handle.
      const id = await Promise.resolve().then(() => select(packet));
      ticket.submit(id);
    } catch {
      ticket.submit(null);
    } finally {
      deciding = false;
    }
  }
  const unsubscribe = scene.subscribeSimulationStep(() => {
    state.steps = timeline.tick - start;
    const current = a.read();
    if (current.phase === 'closed') {
      state.endedAt ??= state.steps;
      return;
    }
    state.revision = current.revision;
    if (current.revision > 0) state.turnedAt ??= state.steps;
    if (!deciding && current.revision === 0 && state.steps % 5 === 0) {
      const ticket = a.offer({destinations:[{id:'return', label:'折返西侧装卸区', position:inbound}],
        validForTicks:18, timeoutMs:500});
      if (ticket) void decide(ticket);
    }
  });
  const done = Promise.all([scene.waitJob(a.id), scene.waitJob(b.id)]).finally(unsubscribe);
  return {
    read:() => ({...state}), done,
    redirect:() => a.redirect({expectedRevision:0, position:inbound}),
    stop() {
      if (!a.cancel()) return false;
      state.stoppedAt = state.steps;
      return true;
    },
    dispose() {
      unsubscribe();
      unschedule?.();
      scene.cancelJob(a.id);
      scene.cancelJob(b.id);
    }
  };
}
