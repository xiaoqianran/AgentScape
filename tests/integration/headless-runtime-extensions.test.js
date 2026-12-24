import { it } from 'vitest';
import { createHeadlessWorld } from '../../sdk/runtime/src/index.js';
import { exerciseExtensionSnapshots } from '../../sdk/runtime/test/extension-roundtrip.mjs';

it('validates and migrates extension snapshot state in the shared headless Runtime',async()=>{
  await exerciseExtensionSnapshots(createHeadlessWorld);
});
