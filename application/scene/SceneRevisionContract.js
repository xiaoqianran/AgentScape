import * as z from 'zod/v4';

export const sceneRevisionInputSchema = z.strictObject({
  after:z.strictObject({worldSessionId:z.uuid(),revision:z.number().int().nonnegative()}).optional(),
  limit:z.number().int().min(1).max(128).default(32)
});
