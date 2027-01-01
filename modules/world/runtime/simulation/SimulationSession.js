import { SimulationClock } from './SimulationClock.js';
import { notifyObserver } from '../../../../foundation/notifyObserver.js';

export const SIMULATION_SESSION_SCHEMA = 'agentscape.simulation-session';
export const SIMULATION_SESSION_VERSION = 1;

export class SimulationSession {
  constructor({
    fixedDt = 1 / 60,
    maxSubSteps = 8,
    executeStep,
    afterStep = null,
    snapshotWorld = null,
    restoreWorld = null,
    events = null,
    journal = null
  } = {}) {
    if (typeof executeStep !== 'function') throw new TypeError('SimulationSession requires executeStep');
    if (snapshotWorld !== null && typeof snapshotWorld !== 'function') throw new TypeError('snapshotWorld must be a function');
    if (restoreWorld !== null && typeof restoreWorld !== 'function') throw new TypeError('restoreWorld must be a function');
    this.clock = new SimulationClock({ fixedDt, maxSubSteps });
    // Local asynchronous decisions cannot outlive a pause, even if playback
    // resumes without advancing the tick. This epoch is never persisted.
    this.pauseVersion = 0;
    this.afterStep = afterStep;
    this.executeStep = executeStep;
    this.snapshotWorld = snapshotWorld;
    this.restoreWorld = restoreWorld;
    this.events = events;
    this.journal = journal;
  }

  get fixedDt() { return this.clock.fixedDt; }
  get tick() { return this.clock.tick; }
  get time() { return this.clock.time; }
  get running() { return this.clock.running; }

  reset() {
    const clock = this.clock.reset();
    this.events?.emit?.('simulation.reset', { tick:clock.tick, time:clock.time, fixedDt:clock.fixedDt });
    return clock;
  }

  play() { return this.clock.play(); }
  pause() { this.pauseVersion++; return this.clock.pause(); }

  subscribeStep(listener) {
    if(typeof listener!=='function')throw new TypeError('Simulation step listener must be a function');
    (this.stepListeners??=new Set()).add(listener);
    return ()=>this.stepListeners?.delete(listener);
  }

  step() {
    const tick = this.clock.tick + 1;
    const time = tick * this.fixedDt;
    if (this.executeStep(this.fixedDt, { tick, time }) === false) {
      return { tick:this.tick, time:this.time, dt:0, skipped:true };
    }
    this.clock.advance();
    if (this.journal && this.snapshotWorld && tick % this.journal.checkpointEvery === 0)
      this.journal.checkpoint(tick, this.snapshotWorld());
    this.afterStep?.({tick,time});
    if(this.stepListeners?.size)for(const listener of [...this.stepListeners])notifyObserver('Simulation step listener failed',()=>listener(this.fixedDt));
    return { tick:this.tick, time:this.time, dt:this.fixedDt };
  }

  pump(timestampMs = performance.now()) {
    const count = this.clock.consume(timestampMs);
    let advanced=0;
    for (let index = 0; index < count && this.running; index += 1) { if(this.step().skipped)break; advanced++; }
    return advanced;
  }

  snapshot() {
    if (!this.snapshotWorld) throw new Error('SimulationSession snapshotWorld is not configured');
    return {
      schema: SIMULATION_SESSION_SCHEMA,
      schemaVersion: SIMULATION_SESSION_VERSION,
      exact: false,
      scope: 'canonical-world+clock',
      clock: this.clock.snapshot(),
      world: this.snapshotWorld()
    };
  }

  async restore(snapshot) {
    this.validateSnapshot(snapshot);
    if (!this.restoreWorld) throw new Error('SimulationSession restoreWorld is not configured');
    const previousTick = this.tick;
    const wasRunning = this.running;
    this.pause();
    try {
      await this.restoreWorld(snapshot.world);
      this.clock.restore(snapshot.clock);
    } finally {
      if (wasRunning) this.play();
    }
    this.events?.emit?.('simulation.restored', {
      tick:this.tick,
      time:this.time,
      fixedDt:this.fixedDt,
      exact:false,
      previousTick
    });
    return snapshot;
  }

  validateSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') throw new TypeError('SimulationSession snapshot must be an object');
    if (snapshot.schema !== SIMULATION_SESSION_SCHEMA || snapshot.schemaVersion !== SIMULATION_SESSION_VERSION) {
      throw new Error('Unsupported SimulationSession snapshot');
    }
    if (snapshot.exact !== false || snapshot.scope !== 'canonical-world+clock') {
      throw new Error('SimulationSession v1 only accepts canonical-world+clock snapshots');
    }
    this.clock.validateSnapshot(snapshot.clock);
    if (!snapshot.world || typeof snapshot.world !== 'object') throw new TypeError('SimulationSession snapshot requires world state');
    return snapshot;
  }
}
