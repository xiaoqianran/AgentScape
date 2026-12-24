import { rolldown } from 'rolldown';
import { copyFile, readdir, lstat, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = relative => fileURLToPath(new URL(relative, import.meta.url));
const build = await rolldown({
  input:{
    index:here('src/index.js'), rapier:here('src/rapier.js'), recast:here('src/recast.js'), jolt:here('src/jolt.js'),
    StaticTileWorker:here('../../modules/navigation/StaticTileWorker.js')
  },
  external:id => !id.startsWith('.') && !id.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(id)
});
try {
  // Keep shared chunks beside the Recast worker: its URL is relative to import.meta.url.
  const dir = here('dist/');
  const stat = await lstat(dir).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw new Error('Invalid Runtime dist directory');
  const { output } = await build.write({ dir, format:'es', chunkFileNames:'shared-[name].js' });
  const keep = new Set(output.map(item => item.fileName));
  for (const entry of ['index','rapier','jolt','recast']) {
    const types = entry+'.d.ts'; await copyFile(here('src/'+types),here('dist/'+types)); keep.add(types);
  }
  for (const file of await readdir(dir)) if (!keep.has(file)) await unlink(here('dist/'+file));
} finally { await build.close(); }
