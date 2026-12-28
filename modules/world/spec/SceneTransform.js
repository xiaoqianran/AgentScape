import * as z from 'zod/v4';

// Authoring and runtime share these bounds; WorldIR uses partial fields to
// distinguish an absent position (auto layout) from an explicit origin.
export const MAX_SCENE_COORDINATE=10000;
export const MIN_UNIFORM_SCALE=0.05;
export const MAX_UNIFORM_SCALE=20;
const coordinate=()=>z.number().finite().min(-MAX_SCENE_COORDINATE).max(MAX_SCENE_COORDINATE);
export const sceneVector3Schema=z.tuple([coordinate(),coordinate(),coordinate()]);
export const sceneQuaternionSchema=z.tuple([z.number().finite(),z.number().finite(),z.number().finite(),z.number().finite()])
  .refine(value=>Math.abs(Math.hypot(...value)-1)<0.0001,'Quaternion must be normalized');
export const sceneScaleSchema=z.number().finite().min(MIN_UNIFORM_SCALE).max(MAX_UNIFORM_SCALE);
export const sceneTransformFields=z.strictObject({position:sceneVector3Schema,quaternion:sceneQuaternionSchema,scale:sceneScaleSchema});
export const sceneTransformPartialSchema=sceneTransformFields.partial();
export const sceneTransformSchema=z.strictObject({
  position:sceneVector3Schema.default(()=>[0,0,0]),
  quaternion:sceneQuaternionSchema.default(()=>[0,0,0,1]),
  scale:sceneScaleSchema.default(1)
});
