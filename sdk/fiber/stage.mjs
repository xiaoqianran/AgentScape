// Same discovery and Vite transforms used by the compatibility Engine, byte-for-byte.
import { copyFile, mkdir } from 'node:fs/promises';
const here = path => new URL(path, import.meta.url);
await mkdir(here('dist/'), {recursive:true});
for (const [source, target] of [
  ['../../application/native-scene/NativeRenderDiscovery.js','discovery.js'],
  ['../../dev/nativeScenePlugin.js','nativeScenePlugin.js'],
  ['../../dev/fiberSourceHints.js','fiberSourceHints.js'],
  ['../engine/src/fiber-vite.d.ts','fiber-vite.d.ts'],
]) await copyFile(here(source), here('dist/'+target));
