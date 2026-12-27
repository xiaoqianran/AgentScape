import * as z from 'zod/v4';

const local=z.tuple([z.number().finite().min(-20).max(20),z.number().finite().min(-20).max(20),z.number().finite().min(-20).max(20)]);
const forward=local.refine(v=>Math.abs(Math.hypot(...v)-1)<1e-4,'Forward must be normalized');
export const objectInteractionPoints=z.array(z.strictObject({
  id:z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),position:local,forward
})).min(1).max(8).refine(points=>new Set(points.map(point=>point.id)).size===points.length,'Duplicate interaction point ID');
