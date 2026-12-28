import { libraries as currentLibraries, legacyLibraries } from './library-cache/index.js';
import {REVISION} from 'three';
import satisfies from 'semver/functions/satisfies.js';

const libraries=REVISION==='187'?legacyLibraries:currentLibraries;
export function listProjectLibraries() {
  return Object.entries(legacyLibraries).map(([specifier,legacy])=>{const lib=libraries[specifier]||legacy;return {specifier,version:lib.version,hash:lib.hash,available:Object.hasOwn(libraries,specifier),...(Object.hasOwn(libraries,specifier)?{}:{requiresThree:'0.187.x'})};});
}

const canonical = name => name?.replace(/^three\/examples\/jsm\//,'three/addons/');
export const isProjectLibrary = name => Object.hasOwn(legacyLibraries,canonical(name));

const fail = (code, name) => Object.assign(new Error(code+': '+name), {code});
const snapshotPath = name => 'agentscape-libs/'+name.replace(/[^a-z0-9-]/gi,'_')+'.js';
const header = (name, lib) => '// AgentScape '+name+' '+lib.version+' sha256:'+lib.hash+'\n';

/** Resolve only known paths, without executing any project or library modules. */
export function projectLibraryResolver(files, resources, snapshots) {
  const resolved = new Map();
  let manifestData, lockData;
  return async name => {
    if (!isProjectLibrary(name)) return null;
    name=canonical(name);
    if (resolved.has(name)) return resolved.get(name);
    const lib = libraries[name], path = snapshotPath(name);
    const needsLegacy=()=>fail('PROJECT_LIBRARY_REQUIRES_THREE',name+' requires the r187 host profile; active r'+REVISION+' (npm run dev -- --mode three-r187 --port 5175)');
    if(!lib)throw needsLegacy();
    manifestData ??= JSON.parse(files['package.json'] ?? '{}');
    lockData ??= JSON.parse(files['package-lock.json'] ?? '{}');
    const pkg = name.split('/').slice(0,name.startsWith('@')?2:1).join('/');
    const locked = lockData?.packages?.['node_modules/'+pkg]?.version;
    const requested = manifestData?.dependencies?.[pkg] ?? manifestData?.devDependencies?.[pkg];
    const legacy=legacyLibraries[name];
    if(REVISION!=='187'&&legacy.version!==lib.version&&(locked===legacy.version||(requested&&satisfies(legacy.version,requested)&&!satisfies(lib.version,requested))))throw needsLegacy();
    if (locked && locked!==lib.version)
      throw fail('PROJECT_LIBRARY_VERSION_MISMATCH',pkg+' locked '+locked+' available '+lib.version);
    if (requested && !satisfies(lib.version,requested) && !(locked && /^(file|workspace):/.test(requested)))
      throw fail('PROJECT_LIBRARY_VERSION_MISMATCH',pkg+' requires '+requested+' available '+lib.version);
    const lowerPath = path.toLowerCase();
    const conflict = [...Object.keys(files), ...Object.keys(resources)].find(key => {
      const lower = key.toLowerCase();
      return lower==='agentscape-libs' || lower.startsWith(lowerPath+'/') ||
        (lower===lowerPath && (key!==path || Object.hasOwn(resources,key)));
    });
    if (conflict) throw fail('PROJECT_LIBRARY_COLLISION',conflict);
    const manifest = header(name,lib);
    if (Object.hasOwn(files,path)) {
      const file = files[path];
      if (!file.startsWith('// AgentScape '+name+' ')) throw fail('PROJECT_LIBRARY_COLLISION',path);
      if(REVISION!=='187'&&legacy.hash!==lib.hash&&file.startsWith(header(name,legacy)))throw needsLegacy();
      if (!file.startsWith(manifest)) throw fail('PROJECT_LIBRARY_VERSION_MISMATCH',name+' expected '+manifest.trim()+' got '+file.split('\n',1)[0].slice(0,160));
    } else {
      files[path] = manifest + await lib.load();
    }
    const bytes = new TextEncoder().encode(files[path].slice(manifest.length));
    const digest = await crypto.subtle.digest('SHA-256',bytes);
    const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
    if (hex !== lib.hash) throw fail('PROJECT_LIBRARY_HASH_MISMATCH',path);
    snapshots[path] = files[path];
    resolved.set(name,path);
    return path;
  };
}
