import * as THREE from 'three';
import { createPosture } from '../../modules/world/runtime/animation/SeatPosture.js';

/** One fixed, horizontal seat and a compatible animated actor in a native session. */
export function createSeatPosture(session, { actorId, seatId, slot }) {
  const { read, approachPosition, sit, stand, update, dispose } = createPosture({
    THREE, world: session.world, actorId, benchId: seatId, seat: slot,
  });
  return { read, approachPosition, sit, stand, update, dispose };
}
