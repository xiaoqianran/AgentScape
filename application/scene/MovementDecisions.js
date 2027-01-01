import * as z from 'zod/v4';
import { sceneObjectIdSchema, sceneVector3Schema } from './SceneProject.js';
import { sceneError } from './SceneContracts.js';

const actions = [{id:'keep', label:'Continue'}, {id:'stop', label:'Stop'}];
const offerSchema = z.strictObject({
  destinations:z.array(z.strictObject({
    id:sceneObjectIdSchema, label:z.string().trim().min(1).max(160), position:sceneVector3Schema
  })).max(8),
  validForTicks:z.int().min(1).max(120).default(12),
  timeoutMs:z.int().min(1).max(5000).default(250)
}).refine(({destinations}) => {
  const ids = [...actions, ...destinations].map(c => c.id);
  return new Set(ids).size === ids.length;
}, 'Duplicate or reserved movement option');

// A controller holds one live question. Selectors get independent copies of
// the same role observation. Coordinates, execution and deadlines stay local.
export function createMovementDecisions(world, actor, goal, active, cancel) {
  const clock = world.simulation;
  let sample, latest;

  function offer(input) {
    if (!active()) return null;
    const {destinations, validForTicks, timeoutMs} = offerSchema.parse(input);
    if (sample?.tick !== clock.tick || sample.pauseVersion !== clock.pauseVersion) {
      const tick = clock.tick, pauseVersion = clock.pauseVersion, at = performance.now();
      const observation = world.queries.observeAgents([actor], {view:'actor'}).observations?.[0];
      if (!active()) return null;
      if (observation?.view !== 'actor' || observation.actorId !== actor || observation.tick !== tick)
        throw sceneError('ACTOR_OBSERVATION_UNAVAILABLE');
      sample = {tick, pauseVersion, at, observation};
    }
    const {tick, pauseVersion, at, observation} = sample;
    const revision = goal.revision;
    const choices = [...actions, ...destinations.map(({id, label}) => ({id, label}))];
    let choice, result;
    function status() {
      if (result) return result;
      if (!active()) return 'closed';
      if (latest !== question || goal.revision !== revision) return 'stale';
      if (clock.pauseVersion !== pauseVersion || clock.tick - tick >= validForTicks ||
          performance.now() - at >= timeoutMs) return 'expired';
      return choice ? 'queued' : 'open';
    }
    function submit(id) {
      const state = status();
      if (state !== 'open') return {status:state === 'queued' || result ? 'used' : state};
      if (id === null) {
        result = 'abstained';
        return {status:result};
      }
      if (!choices.some(option => option.id === id)) return {status:'invalid'};
      choice = id;
      return {status:'queued'};
    }
    function apply() {
      if (!choice || result) return;
      const state = status();
      if (state !== 'queued') result = state;
      else if (choice === 'stop') result = cancel() ? 'cancelled' : 'closed';
      else if (choice === 'keep') result = 'kept';
      else result = goal.redirect(revision, destinations.find(d => d.id === choice).position).status;
    }
    const question = {apply};
    latest = question;
    return Object.freeze({
      read:() => status() === 'open' ? structuredClone({revision, observation, choices}) : null,
      submit, status
    });
  }
  return {offer, flush:() => latest?.apply(), discard:() => { latest = null; }};
}
