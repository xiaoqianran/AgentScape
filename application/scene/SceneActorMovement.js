import * as z from 'zod/v4';
import { MovementGoal } from '../../modules/world/runtime/systems/MovementGoal.js';
import { sceneObjectIdSchema, sceneVector3Schema } from './SceneProject.js';
import { createMovementDecisions } from './MovementDecisions.js';

export const actorMovementSchema = z.strictObject({actor:sceneObjectIdSchema, position:sceneVector3Schema});
const redirectSchema = z.strictObject({expectedRevision:z.int().nonnegative(), position:sceneVector3Schema});

// A local capability, bound to one admission. Never accept an actor, owner,
// job ID or new resource from a redirect. Only the host can issue a handle.
export function createSceneActorMovement(world, {actor, position}, admission) {
  const locomotion = world.locomotion, epoch = locomotion.navigationEpoch;
  const record = world.store.get(actor);
  let invalidated = false;
  const isCurrent = () => !invalidated && !world.disposed && !world.faultCode &&
    world.locomotion === locomotion && locomotion.navigationEpoch === epoch &&
    world.store.has(actor) && world.store.get(actor) === record && record.active !== false &&
    !world.interactions.heldByAgent(actor);
  let decisions;
  const goal = new MovementGoal(position, () => admission.isCurrent() && isCurrent(), () => decisions?.flush());

  function bind(id, cancelJob, done) {
    let generation = 0;
    const invalidate = () => {
      invalidated = true;
      if (admission.isCurrent()) cancelJob(id);
    };
    const stops = ['simulation.reset', 'simulation.restored', 'scene.restored', 'environment.replaced']
      .map(event => world.events.on(event, invalidate));
    done.then(() => {
      goal.close();
      for (const stop of stops) stop();
    });
    function issue() {
      const mine = ++generation;
      const active = () => mine === generation && goal.active;
      const cancel = () => active() && cancelJob(id).cancellationRequested;
      const inbox = createMovementDecisions(world, actor, goal, active, cancel);
      decisions = inbox;
      return Object.freeze({
        id, actor,
        read() {
          if (!active()) return {phase:'closed'};
          const motion = locomotion.status(actor);
          return {
            tick:world.simulation.tick, revision:goal.revision, target:[...goal.target],
            position:world.physics.getPosition(actor)?.slice() ?? null,
            phase:motion.revision !== goal.revision ? 'queued' : motion.phase ?? motion.status,
            speed:motion.v ?? 0
          };
        },
        redirect(input) {
          if (!active()) return {status:'closed'};
          const {expectedRevision, position} = redirectSchema.parse(input);
          const update = goal.redirect(expectedRevision, position);
          if (update.status === 'kept' || update.status === 'accepted') inbox.discard();
          return update;
        },
        cancel, offer:inbox.offer,
        handoff:() => active() ? issue() : null
      });
    }
    return issue();
  }
  return {goal, isCurrent, bind};
}
