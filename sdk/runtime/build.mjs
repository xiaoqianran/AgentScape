import { rolldown } from 'rolldown';
import { copyFile, readdir, lstat, readFile, writeFile, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const here = relative => fileURLToPath(new URL(relative, import.meta.url));
const families = ['rapier','jolt','recast'];
const provider = process.argv[2];
if (provider && !families.includes(provider)) throw new Error('Unknown Runtime provider: '+provider);
const outputDir = provider ? here('../providers/'+provider+'/dist') : here('dist');
const input = provider ? {index:here('src/'+provider+'.js')} : {index:here('src/index.js'),state:here('../../modules/world/runtime/WorldState.js'),'physics-host':here('src/physics-host.js'),storage:here('src/storage.js')};
// A module worker must resolve relative to the installed Recast provider, not the app or Runtime.
if (provider==='recast') input.StaticTileWorker = here('../../modules/navigation/StaticTileWorker.js');
const build = await rolldown({input,external:id=>!id.startsWith('.') && !id.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(id)});
try {
  const stat = await lstat(outputDir).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw new Error('Invalid dist directory: '+outputDir);
  const {output} = await build.write({dir:outputDir,format:'es',chunkFileNames:'shared-[name].js'});
  const keep = new Set(output.map(item=>item.fileName));
  if (provider) {
    // Declarations are shared with the compatibility entry: never copy the host's runtime types.
    const types = (await readFile(here('src/'+provider+'.d.ts'),'utf8')).replace("'./index.js'","'agentscape3d-runtime'");
    await writeFile(join(outputDir,'index.d.ts'),types);
    keep.add('index.d.ts');
  } else {
    for (const id of families) {
      const {name} = JSON.parse(await readFile(here('../providers/'+id+'/package.json'),'utf8'));
      const target = id+'.js';
      await writeFile(join(outputDir,target),'export * from '+JSON.stringify(name)+';\n');
      keep.add(target);
    }
    for (const id of ['index','state','physics-host','storage',...families]) {
      const file=id+'.d.ts';
      await copyFile(here('src/'+file), join(outputDir,file));
      keep.add(file);
    }
  }
  for (const file of await readdir(outputDir)) if (!keep.has(file)) await unlink(join(outputDir,file));
} finally { await build.close(); }
