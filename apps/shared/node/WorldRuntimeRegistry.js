import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative, sep, isAbsolute } from 'node:path';
import { createExampleCatalog, WORLD_CATALOG_URL } from '../../../application/native-scene/ExampleWorldCatalog.js';

export { WORLD_CATALOG_URL };
export const WORLD_ROOT_HEADER = 'X-AgentScape-World-Root';

// Compare host and CLI directories without publishing the actual local path.
export const worldRootIdentity = directory =>
  createHash('sha256').update(realpathSync(directory)).digest('hex');

const projectRoute = /^\/code-projects\/catalog\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;
const inside = (root, file) => {
  const path = relative(root, file);
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
};

function checkedFile(root, path) {
  const file = realpathSync(resolve(root, path));
  if (!inside(root, file) || !statSync(file).isFile()) throw new Error('WORLD_FILE_OUTSIDE_ROOT: ' + path);
  return file;
}

/** Filesystem access is only to a directory explicitly selected by the host.
 * No HTTP endpoint accepts a file path. Local source is trusted by the operator;
 * this is a catalogue boundary, not a sandbox for the compiler or JS.
 */
export function discoverWorlds(directory, { local = false, onInvalid = null, baseWorlds = [] } = {}) {
  const root = realpathSync(directory), entries = [];
  function visit(dir) {
    for (const item of readdirSync(dir, { withFileTypes: true }).sort((a,b)=>a.name.localeCompare(b.name))) {
      if (item.name.startsWith('.') || item.name === 'node_modules' || item.isSymbolicLink()) continue;
      const file = resolve(dir, item.name);
      if (item.isDirectory()) visit(file);
      else if (item.isFile() && item.name === 'world.example.json') {
        const path = 'examples/' + relative(root, file).split(sep).join('/');
        try { entries.push([path, JSON.parse(readFileSync(file, 'utf8'))]); }
        catch(error) { if(!onInvalid)throw error;onInvalid(error); }
      }
    }
  }
  visit(root);
  const validate=world=>{
    for (const file of [world.entry, world.projectFile, world.resourcesFile, world.previewFile].filter(Boolean))
      checkedFile(root, file.slice('examples/'.length));
    return local ? Object.freeze({ ...world, local: true, previewFile: null, previewUrl: null }) : world;
  };
  if(!onInvalid&&!baseWorlds.length)return createExampleCatalog(entries).map(validate);
  const worlds=[...baseWorlds],slugs=new Set(worlds.map(world=>world.slug)),ids=new Set(worlds.map(world=>world.id));
  for(const entry of entries){
    try{
      const world=validate(createExampleCatalog([entry])[0]);
      if(slugs.has(world.slug)||ids.has(world.id))throw new Error('WORLD_REGISTRY_CONFLICT: '+world.slug);
      worlds.push(world);slugs.add(world.slug);ids.add(world.id);
    }catch(error){if(!onInvalid)throw error;onInvalid(error);}
  }
  return worlds.sort((a,b)=>a.slug.localeCompare(b.slug));
}

/** The existing portable format is also the runtime compiler output. */
export async function packageWorld(directory, world) {
  const root = realpathSync(directory);
  const file = path => checkedFile(root, path.slice('examples/'.length));
  if (world.entry) {
    const { buildCodeProject } = await import('./WorldCompiler.js');
    const resources = world.resourcesFile ? JSON.parse(await readFile(file(world.resourcesFile), 'utf8')) : {};
    return buildCodeProject({ entry: file(world.entry), id: world.id, name: world.name, resources });
  }
  const project = JSON.parse(await readFile(file(world.projectFile), 'utf8'));
  if (project.schema !== 'agentscape.code-project' || project.schemaVersion !== 1 || typeof project.source !== 'string')
    throw new Error('EXAMPLE_WORLD_PROJECT_INVALID: ' + world.slug);
  if (project.id === world.id) return project;
  if (project.integrity || project.runtime || project.state || project.machines || project.edits || project.semanticReviews)
    throw new Error('EXAMPLE_WORLD_SAVED_ID_MISMATCH: ' + world.slug);
  return { ...project, id: world.id, name: world.name };
}

export function createWorldRegistry({ directory, local = false, baseWorlds = [], onInvalid = null }) {
  directory=realpathSync(directory);
  const rootIdentity=local?worldRootIdentity(directory):null;
  const inFlight = new Map();
  const list=()=>discoverWorlds(directory,{local,onInvalid,baseWorlds});
  function build(world) {
    // Coalesce concurrent requests only. Recompile on next access; never serve
    // stale output after a dependency edit or persist rejected builds.
    const key = JSON.stringify([world.id,world.entry,world.projectFile,world.resourcesFile,world.name]);
    if (!inFlight.has(key)) {
      inFlight.set(key, packageWorld(directory, world).finally(() => inFlight.delete(key)));
    }
    return inFlight.get(key);
  }
  return { list, build, rootIdentity };
}

/** Shared GET/HEAD routes for Vite and the installed runtime host. */
export function createWorldRuntimeHandler({ registry, logError = () => {}, fallthrough = () => false }) {
  const send = (request, response, status, value) => {
    const body=request.method === 'HEAD' ? undefined : JSON.stringify(value);
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end(body);
  };
  return async (request, response) => {
    const path = request.url?.split('?', 1)[0];
    const route = projectRoute.exec(path || '');
    if (path !== WORLD_CATALOG_URL && !route) return false;
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.setHeader('Allow', 'GET, HEAD');
      send(request, response, 405, { code: 'WORLD_RUNTIME_METHOD_NOT_ALLOWED' });
      return true;
    }
    try {
      const worlds = registry.list();
      if (path === WORLD_CATALOG_URL) {
        if(registry.rootIdentity)response.setHeader(WORLD_ROOT_HEADER,registry.rootIdentity);
        send(request, response, 200, worlds);
      }
      else {
        const world = worlds.find(item => item.slug === route[1]);
        if (!world) send(request, response, 404, { code: 'WORLD_NOT_FOUND' });
        else if (fallthrough(world)) return false;
        else send(request, response, 200, await registry.build(world));
      }
    } catch (error) {
      logError(error);
      send(request, response, 500, { code: 'WORLD_RUNTIME_BUILD_FAILED' });
    }
    return true;
  };
}
