import * as z from 'zod/v4';

// An authored purpose is a hint, never a command, permission, or proof of benefit.
export const purposeKey = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
  .refine(s=>!['constructor','prototype'].includes(s));
export const objectPurposes = z.array(z.strictObject({
  need:purposeKey, recipe:purposeKey, version:z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),
  slot:purposeKey.optional(),group:purposeKey.optional()
}).refine(p=>Boolean(p.slot)===Boolean(p.group),'Multi-object purposes require both slot and group')).min(1).max(8).refine(items=>new Set(items.map(p=>p.recipe+'@'+p.version)).size===items.length,
  'Duplicate purpose recipe on object');
