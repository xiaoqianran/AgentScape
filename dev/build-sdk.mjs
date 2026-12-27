import { rolldown } from 'rolldown';
import { build as buildVite } from 'vite';
import { readFile, writeFile, mkdir, copyFile, rm, lstat, cp, open, unlink, readdir } from 'node:fs/promises';
import { resolve, dirname, basename, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deduplicateStudioAssets } from './deduplicateStudioAssets.mjs';

const root = new URL('../', import.meta.url);
const corePackage = new URL('sdk/typescript/', root);
const enginePackage = new URL('sdk/engine/', root);
const studioPackage = new URL('sdk/studio/', root);
const allowed = new Set(['--core', '--engine', '--studio']);
const flags = process.argv.slice(2);
const snapshotIndex = flags.indexOf('--snapshot');
const snapshot = snapshotIndex >= 0 ? flags.splice(snapshotIndex, 2)[1] : null;
if (snapshotIndex >= 0 && !snapshot) throw new Error('SDK_SNAPSHOT_PATH_REQUIRED');
if (flags.some(flag => !allowed.has(flag))) throw new Error('Unknown SDK build target: ' + flags.join(' '));
const enabled = name => !flags.length || flags.includes('--' + name);

// Serialize shared output writes when independent SDK contract suites build in parallel.
async function acquireBuildLock() {
  const url = new URL('sdk/.build-sdk.lock', root);
  for (let i = 0; i < 1200; i++) {
    try {
      const handle = await open(url, 'wx');
      await handle.writeFile(JSON.stringify({ pid: process.pid, startedAt: Date.now() }));
      return async () => {
        try { await handle.close(); } finally { await unlink(url).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        }); }
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (i % 30 === 0) {
        try {
          const record = JSON.parse(await readFile(url, 'utf8'));
          if (Number.isInteger(record.pid) && record.pid > 0) {
            try { process.kill(record.pid, 0); }
            catch (error) { if (error.code === 'ESRCH') await unlink(url).catch(() => {}); }
          }
        } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  throw new Error('SDK_BUILD_LOCK_TIMEOUT: another build did not release its lock');
}

async function cleanDirectory(directory, parent) {
  const target = resolve(fileURLToPath(directory));
  if (dirname(target) !== resolve(fileURLToPath(parent))) throw new Error('Invalid SDK output path: ' + target);
  const existing = await lstat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing?.isSymbolicLink()) throw new Error('SDK output cannot be a symlink: ' + target);
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
}

async function bundleFile(input, output, options = {}, outputOptions = {}) {
  const build = await rolldown({ input: fileURLToPath(input), ...options });
  try {
    await build.write({ file: fileURLToPath(output), format: 'es', sourcemap: 'hidden', ...outputOptions });
  } finally {
    await build.close();
  }
}

// Contract tests write directly into isolated outputs. They neither contend
// for the shared package build lock nor copy a second full runtime tree.
async function resolveSnapshot(target) {
  if (!target) return null;
  const directory = resolve(target);
  const parent = resolve(fileURLToPath(root));
  if (dirname(directory) !== parent ||
      !['.tmp-sdk-', '.tmp-sdk-journey-'].some(prefix => basename(directory).startsWith(prefix))) {
    throw new Error('SDK_SNAPSHOT_OUTSIDE_TEST_DIRECTORY');
  }
  await mkdir(directory, { recursive: true });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('SDK_SNAPSHOT_DIRECTORY_INVALID');
  return pathToFileURL(directory + sep);
}
const snapshotRoot = await resolveSnapshot(snapshot);

async function buildCore() {
  const dist = snapshotRoot ? new URL('core/', snapshotRoot) : new URL('dist/', corePackage);
  await cleanDirectory(dist, snapshotRoot || corePackage);
  await bundleFile(new URL('src/core.js', corePackage), new URL('core.js', dist));
  await bundleFile(new URL('src/index.ts', corePackage), new URL('index.js', dist));
  await copyFile(new URL('src/core.d.ts', corePackage), new URL('core.d.ts', dist));
  await copyFile(new URL('src/index.d.ts', corePackage), new URL('index.d.ts', dist));
  const manifest = JSON.parse(await readFile(new URL('package.json', corePackage), 'utf8'));
  if (Object.keys(manifest.dependencies || {}).length || manifest.bin ||
    Object.keys(manifest.exports || {}).some(key => !['.', './core'].includes(key))) {
    throw new Error('Core package must not require engine dependencies, CLI or plugin entrypoints');
  }
  console.log('agentscape3d core built without engine, Studio or MCP');
}

async function buildEngine() {
  const dist = new URL('dist/', snapshotRoot || enginePackage);
  await cleanDirectory(dist, snapshotRoot || enginePackage);
  const manifest = JSON.parse(await readFile(new URL('package.json', enginePackage), 'utf8'));
  const rootManifest = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  if (manifest.dependencies?.three) throw new Error('Engine must use host-provided Three.js');
  for (const [name, version] of Object.entries(manifest.dependencies || {})) {
    if (rootManifest.dependencies[name] !== version) throw new Error('Engine dependency drift: ' + name);
  }
  const engineBuild = await rolldown({
    input: fileURLToPath(new URL('src/index.ts', enginePackage)),
    // Browser and Node consume the same immutable offline library snapshots.
    // All output chunks live at the dist root; keep this package-relative import.
    plugins:[{name:'shared-project-libraries',resolveId(id) {
      if (id==='./library-cache/index.js'||id==='./library-cache/pages.js')
        return {id:'./runtime/application/native-scene/'+id.slice(2),external:true};
    }}],
    external: id => !id.startsWith('.') && !id.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(id)
  });
  try {
    await engineBuild.write({
      dir: fileURLToPath(dist), format: 'es', entryFileNames: 'index.js', sourcemap: 'hidden'
    });
  } finally {
    await engineBuild.close();
  }
  await bundleFile(new URL('src/core.js', corePackage), new URL('core.js', dist));
  const runtime = new URL('runtime/', dist);
  await mkdir(runtime);
  await mkdir(new URL('sdk/extras/', runtime), {recursive:true});
  // The raw Node runtime follows these relative leaf imports; the browser bundle
  // inlines them. Ship only the shared leaf sources, not an Extras dependency.
  for (const file of ['scope.js','lifecycle.js','display.js']) await copyFile(new URL('sdk/extras/'+file,root),new URL('sdk/extras/'+file,runtime));
  const libraryCache=new URL('application/native-scene/library-cache/',root);
  for (const directory of ['application', 'modules', 'foundation', 'apps/mcp-server', 'apps/server', 'apps/shared/node', 'public/assets']) {
    await cp(new URL(directory, root), new URL(directory, runtime), { recursive: true,
      filter:source=>!['tasks.jsonl','node_modules'].includes(basename(source))&&resolve(source)!==resolve(fileURLToPath(libraryCache)) });
  }
  // The generated local catalogue may be shared by development worktrees via
  // a directory junction. npm pack omits symlinks, so ship these specific bytes.
  const libraryDestination=new URL('application/native-scene/library-cache/',runtime);
  const libraryFiles=await readdir(libraryCache,{withFileTypes:true});
  if(!['index.js','pages.js'].every(name=>libraryFiles.some(entry=>entry.name===name&&entry.isFile())))
    throw new Error('Generated project library catalogue missing');
  await mkdir(libraryDestination,{recursive:true});
  for(const entry of libraryFiles){
    if(!entry.isFile()||!/^[a-zA-Z0-9_.-]+\.js$/.test(entry.name))throw new Error('Unexpected generated project library: '+entry.name);
    await copyFile(new URL(entry.name,libraryCache),new URL(entry.name,libraryDestination));
  }
  await bundleFile(new URL('apps/shared/ThreeSourceAdapter.js', root), new URL('apps/shared/ThreeSourceAdapter.js', runtime));
  await copyFile(new URL('package-lock.json', root), new URL('package-lock.json', runtime));
  await copyFile(new URL('package.json', root), new URL('package.json', runtime));
  // Preserve the source module graph: both SDKs use the very same kernel, not a second bundled engine.
  const headless=new URL('sdk/runtime/',runtime);
  await mkdir(headless,{recursive:true});
  await cp(new URL('sdk/runtime/src/',root),new URL('src/',headless),{recursive:true});
  await writeFile(new URL('package.json',headless),JSON.stringify({type:'module',imports:{'#physics-host':'./src/physics-host.js'}}));
  await copyFile(new URL('src/node.mjs', enginePackage), new URL('node.js', dist));
  await copyFile(new URL('src/physics.mjs', enginePackage), new URL('physics.js', dist));
  await copyFile(new URL('src/physics.d.ts', enginePackage), new URL('physics.d.ts', dist));
  await copyFile(new URL('dev/nativeScenePlugin.js', root), new URL('nativeScenePlugin.js', dist));
  await bundleFile(new URL('dev/fiberSourceHints.js', root), new URL('fiberSourceHints.js', dist));
  await copyFile(new URL('src/fiber-vite.mjs', enginePackage), new URL('fiber-vite.js', dist));
  await copyFile(new URL('src/fiber-vite.d.ts', enginePackage), new URL('fiber-vite.d.ts', dist));
  await copyFile(new URL('src/runtime-host.d.ts', enginePackage), new URL('runtime-host.d.ts', dist));
  await writeFile(new URL('runtime-host.js', dist), "export { buildCodeProject } from './runtime/apps/shared/node/WorldCompiler.js';\nexport { createWorldRegistry, createWorldRuntimeHandler } from './runtime/apps/shared/node/WorldRuntimeRegistry.js';\nexport { runWorldRuntimeCli } from './runtime/apps/shared/node/WorldRuntimeCli.js';\n");
  await writeFile(new URL('mcp.js', dist), "export { startServer } from './runtime/apps/mcp-server/main.mjs';\n");
  await bundleFile(new URL('application/code-execution/BrowserCodeWorker.js', root), new URL('BrowserCodeWorker.js', dist));
  await bundleFile(new URL('modules/navigation/StaticTileWorker.js', root), new URL('StaticTileWorker.js', dist), {}, {codeSplitting:false});
  await bundleFile(new URL('modules/world/generated/VisualDecodeWorker.js', root), new URL('VisualDecodeWorker.js', dist), {}, {codeSplitting:false});
  await copyFile(new URL('src/index.d.ts', enginePackage), new URL('index.d.ts', dist));
  await copyFile(new URL('src/core.d.ts', corePackage), new URL('core.d.ts', dist));
  await copyFile(new URL('src/node.d.ts', enginePackage), new URL('node.d.ts', dist));
  await copyFile(new URL('src/mcp.d.ts', enginePackage), new URL('mcp.d.ts', dist));
  console.log('agentscape3d-engine runtime and optional MCP entry built');
}

async function buildStudio() {
  const site = new URL('site/', snapshotRoot || studioPackage);
  const viteOptions = { root: fileURLToPath(root), configFile: fileURLToPath(new URL('vite.config.js', root)) };
  if (snapshotRoot) {
    await cleanDirectory(site, snapshotRoot);
    await buildVite({ ...viteOptions, build: { outDir: fileURLToPath(site), emptyOutDir: false } });
  } else {
    await buildVite(viteOptions);
    await cleanDirectory(site, studioPackage);
    await cp(new URL('dist/', root), site, { recursive: true });
  }
  await deduplicateStudioAssets(site);
  console.log('agentscape3d-studio standalone website built');
}

const release = snapshotRoot ? null : await acquireBuildLock();
try {
  if (enabled('core')) await buildCore();
  if (enabled('engine')) await buildEngine();
  if (enabled('studio')) await buildStudio();

} finally {
  await release?.();
}
