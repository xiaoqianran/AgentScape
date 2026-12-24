import * as z from 'zod/v4';
import { sceneObjectIdSchema } from './SceneProject.js';

export const physicsInspectInput = z.strictObject({ id: z.string().min(1).max(256) });
const remotePosition = z.number().min(-100).max(100);
export const navigationInput = z.strictObject({
  actor: sceneObjectIdSchema, position: z.tuple([remotePosition, remotePosition, remotePosition])
});
export const expectedSceneRevision = z.int().nonnegative();
