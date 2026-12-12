import {sourceBytes} from '../../../application/native-scene/ProjectSize.js';
import { rolldown } from 'rolldown';
import { listProjectLibraries } from '../../../application/native-scene/ProjectLibraries.js';
import { compileCodeProjectModules } from '../../../application/native-scene/CodeProjectModules.js';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, posix, basename } from 'node:path';

const VIRTUAL_PREFIX = '\0agentscape-world:';
const validPath = path => typeof path === 'string' && path.length <= 180 &&
  path.split('/').every(part => part !== '.' && part !== '..' && /^[A-Za-z0-9_.-]+$/.test(part));
const script = /\.(?:m?js|m?ts)$/;
const rawFile = /\.(?:glsl|vert|frag|wgsl|txt)$/;

/** Compile in-memory project files without creating a temporary npm project.
 * Relative files, host Three.js and the offline catalogue are admitted in this mode.
 * Installed npm dependencies are resolved by the disk compiler.
 */
function virtualProject(entry, files) {
  if (!files || typeof files !== 'object' || Array.isArray(files) ||
      !validPath(entry) || !script.test(entry) || !Object.hasOwn(files, entry))
    throw new Error('WORLD_VIRTUAL_ENTRY_INVALID');
  let size = 0;
  for (const [name, source] of Object.entries(files)) {
    if (!validPath(name) || typeof source !== 'string' ||
        !(script.test(name) || rawFile.test(name) || name.endsWith('.json')))
      throw new Error('WORLD_VIRTUAL_FILE_INVALID: ' + name);
    size += Buffer.byteLength(source);
  }
  if (size > sourceBytes) throw new Error('WORLD_VIRTUAL_SIZE_LIMIT');
  return {
    name: 'agentscape-virtual-world',
    resolveId(specifier, importer) {
      if (!importer && specifier === entry) return VIRTUAL_PREFIX + entry;
      if (specifier === 'three') return null;
      if (!importer?.startsWith(VIRTUAL_PREFIX) || !/^\.\.?\//.test(specifier))
        throw new Error('WORLD_VIRTUAL_IMPORT_UNSUPPORTED: ' + specifier);
      const raw = specifier.endsWith('?raw');
      const path = posix.normalize(posix.join(posix.dirname(importer.slice(VIRTUAL_PREFIX.length)),
        raw ? specifier.slice(0, -4) : specifier));
      if (!validPath(path) || !Object.hasOwn(files, path))
        throw new Error('WORLD_VIRTUAL_IMPORT_NOT_FOUND: ' + specifier);
      return VIRTUAL_PREFIX + path + (raw ? '?raw' : '');
    },
    load(id) {
      if (!id.startsWith(VIRTUAL_PREFIX)) return null;
      const name = id.slice(VIRTUAL_PREFIX.length);
      const raw = name.endsWith('?raw');
      const path = raw ? name.slice(0, -4) : name;
      if (raw || rawFile.test(path)) return 'export default ' + JSON.stringify(files[path]) + ';';
      if (path.endsWith('.json')) return 'export default ' + JSON.stringify(JSON.parse(files[path])) + ';';
      return { code: files[path], moduleType: /\.m?ts$/.test(path) ? 'ts' : 'js' };
    }
  };
}

const rawPrefix = '\0agentscape-raw:';
const rawSource = value => /\?(?:raw)$/.test(value) || /\.(?:glsl|vert|frag|wgsl|txt)$/.test(value);

/** Build a normal ESM/npm project into editable offline Code Project files. */
export async function buildCodeProject({ entry, id, name = id, resources = {}, files = null }) {
  const virtual = files === null ? null : virtualProject(entry, files);
  const externals = new Set(['three','three/webgpu','three/tsl']);
  if (virtual) for (const {specifier} of listProjectLibraries()) {
    externals.add(specifier);
    if(specifier.startsWith('three/addons/'))externals.add(specifier.replace('three/addons/','three/examples/jsm/'));
  }
  // Use the same native-entry detection as Studio before resolving installed dependencies.
  let adapted=null;
  if(!virtual&&script.test(entry)){
    const source=await readFile(entry,'utf8');
    if(!source.includes('createProject')){
      const {analyzeThreeEntry,generateThreeFactory}=await import('../ThreeSourceAdapter.js');
      const plan=analyzeThreeEntry(source,basename(entry),resources);
      if(plan.adapted)adapted=generateThreeFactory(plan);
    }
  }
  const bundle = await rolldown({
    input: virtual ? entry : resolve(entry),
    // Do not bundle a second copy of Three.js into the embedded Studio Runtime.
    external: specifier => externals.has(specifier),
    plugins: virtual ? [virtual] : [{
      name: 'code-project-text-imports',
      resolveId(specifier, importer) {
        if (!importer || !/^\.\.?\//.test(specifier) || !rawSource(specifier)) return null;
        const path = specifier.endsWith('?raw') ? specifier.slice(0, -4) : specifier;
        return rawPrefix + resolve(dirname(importer), path);
      },
      async load(id) {
        if(adapted&&!id.startsWith(rawPrefix)&&resolve(id)===resolve(entry))return {code:adapted,moduleType:/\.m?ts$/.test(entry)?'ts':'js'};
        if (!id.startsWith(rawPrefix)) return null;
        const content = await readFile(id.slice(rawPrefix.length), 'utf8');
        return 'export default ' + JSON.stringify(content) + ';';
      }
    }]
  });
  try {
    const { output } = await bundle.generate({
      format: 'es', codeSplitting: !virtual, entryFileNames: 'main.js',
      chunkFileNames: 'chunks/[name]-[hash].js'
    });
    const chunks = output.filter(item => item.type === 'chunk');
    const main = chunks.find(item => item.isEntry);
    if (!main || main.fileName !== 'main.js' || output.some(item => item.type === 'asset'))
      throw new Error('PROJECT_BUNDLE_EXTERNAL_RESOURCES: embed binary resources explicitly');
    const names = new Set(chunks.map(item => item.fileName));
    for (const chunk of chunks) {
      for (const dependency of [...chunk.imports, ...chunk.dynamicImports]) {
        if (!externals.has(dependency) && !names.has(dependency))
          throw new Error('PROJECT_BUNDLE_EXTERNAL_IMPORT: ' + dependency);
      }
    }
    const project = { schema: 'agentscape.code-project', schemaVersion: 1, id, name,
      entry: main.fileName, source: main.code,
      files: Object.fromEntries(chunks.filter(chunk => chunk !== main)
        .map(chunk => [chunk.fileName, chunk.code])), resources };
    if (virtual) await compileCodeProjectModules(project,project.files);
    return project;
  } finally { await bundle.close(); }
}

