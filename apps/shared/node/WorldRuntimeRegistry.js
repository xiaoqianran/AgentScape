import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, relative, sep, isAbsolute } from 'node:path';
import { createExampleCatalog } from '../../../application/native-scene/ExampleWorldCatalog.js';
import { buildCodeProject } from './WorldCompiler.js';

export const WORLD_CATALOG_URL = '/code-projects/catalog.json';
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
export function discoverWorlds(directory, { local = false, onInvalid = null } = {}) {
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
  if(!onInvalid)return createExampleCatalog(entries).map(validate);
  const worlds=[],slugs=new Set(),ids=new Set();
  for(const entry of entries){
    try{
      const world=validate(createExampleCatalog([entry])[0]);
      if(slugs.has(world.slug)||ids.has(world.id))throw new Error('WORLD_REGISTRY_CONFLICT: '+world.slug);
      worlds.push(world);slugs.add(world.slug);ids.add(world.id);
    }catch(error){onInvalid(error);}
  }
  return worlds.sort((a,b)=>a.slug.localeCompare(b.slug));
}

/** The existing portable format is also the runtime compiler output. */
export async function packageWorld(directory, world) {
  const root = realpathSync(directory);
  const file = path => checkedFile(root, path.slice('examples/'.length));
  if (world.entry) {
    const resources = world.resourcesFile ? JSON.parse(await readFile(file(world.resourcesFile), 'utf8')) : {};
    return buildCodeProject({ entry: file(world.entry), id: world.id, name: world.name, resources });
  }
  const project = JSON.parse(await readFile(file(world.projectFile), 'utf8'));
  if (project.schema !== 'agentscape.code-project' || project.schemaVersion !== 1 || typeof project.source !== 'string')
    throw new Error('EXAMPLE_WORLD_PROJECT_INVALID: ' + world.slug);
  if (project.id === world.id) return project;
  if (project.integrity || project.runtime || project.state || project.machines || project.edits)
    throw new Error('EXAMPLE_WORLD_SAVED_ID_MISMATCH: ' + world.slug);
  return { ...project, id: world.id, name: world.name };
}

export function createWorldRegistry({ directory, local = false, baseWorlds = [], onInvalid = null }) {
  const inFlight = new Map();
  function list() {
    const worlds = discoverWorlds(directory, { local, onInvalid });
    const slugs = new Set(baseWorlds.map(world => world.slug));
    const ids = new Set(baseWorlds.map(world => world.id));
    const accepted=[];
    for (const world of worlds) {
      if (slugs.has(world.slug) || ids.has(world.id)) {
        const error=new Error('WORLD_REGISTRY_CONFLICT: ' + world.slug);
        if(!onInvalid)throw error;
        onInvalid(error);continue;
      }
      slugs.add(world.slug); ids.add(world.id);accepted.push(world);
    }
    return [...baseWorlds, ...accepted].sort((a, b) => a.slug.localeCompare(b.slug));
  }
  function build(world) {
    // Coalesce concurrent requests only. Recompile on next access; never serve
    // stale output after a dependency edit or persist rejected builds.
    const key = world.manifest + ':' + world.id;
    if (!inFlight.has(key)) {
      inFlight.set(key, packageWorld(directory, world).finally(() => inFlight.delete(key)));
    }
    return inFlight.get(key);
  }
  return { list, build };
}

/** Shared GET/HEAD routes for Vite and the installed runtime host. */
export function createWorldRuntimeHandler({ registry, logError = () => {}, fallthrough = () => false }) {
  const send = (request, response, status, value) => {
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end(request.method === 'HEAD' ? undefined : JSON.stringify(value));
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
      if (path === WORLD_CATALOG_URL) send(request, response, 200, worlds);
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
