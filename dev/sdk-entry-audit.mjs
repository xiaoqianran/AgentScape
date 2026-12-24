// Scan only files present in the npm archive. Delayed edges are not an initial import cost.
import { readFileSync } from 'node:fs';
import { posix as path, join } from 'node:path';
import { isBuiltin } from 'node:module';
import { init, parse } from 'es-module-lexer';

await init;
const sorted = set => [...set].sort();
export const packageName = id => id.split('/').slice(0,id.startsWith('@') ? 2 : 1).join('/');
const code = id => /\.[cm]?js$/.test(id);
const normal = id => id.replace(/^\.\//, '');
export function entryMap(manifest) {
  const entries = {};
  for (const [key, value] of Object.entries(manifest.exports ?? {})) {
    if (typeof value === 'string') entries[key] = normal(value);
    else for (const [condition,target] of Object.entries(value)) {
      if (condition !== 'types') entries[key+'#'+condition] = normal(target);
    }
  }
  for (const [key,value] of Object.entries(manifest.bin ?? {})) entries['bin:'+key] = normal(value);
  return entries;
}
export function inspectArchive(directory, paths, manifest) {
  const files = new Set(paths), cache = new Map(), origins = {};
  function imports(file) {
    if (cache.has(file)) return cache.get(file);
    const source = readFileSync(join(directory,file),'utf8');
    const edges = parse(source)[0].filter(x=>x.d!==-2).map(x=>({id:x.n, lazy:x.d>=0}));
    cache.set(file,edges);
    return edges;
  }
  const entries = {};
  for (const [key,file] of Object.entries(entryMap(manifest))) {
    if (!files.has(file)) throw new Error('Missing packed entry '+key+': '+file);
    const visit = includeLazy => {
      const seen = new Set(), external = new Set(), builtins = new Set(), opaque = new Set(), missing = new Set();
      const stack = [file];
      while (stack.length) {
        const here = stack.pop();
        if (seen.has(here)) continue;
        seen.add(here);
        for (const {id,lazy} of imports(here)) {
          if (!includeLazy && lazy) continue;
          if (!id) { opaque.add(here); continue; }
          if (id.startsWith('.')) {
            const target = path.normalize(path.join(path.dirname(here),id));
            if (!files.has(target)) missing.add(here+' -> '+id);
            else if (code(target)) stack.push(target);
          } else if (isBuiltin(id)) builtins.add(id.replace(/^node:/,''));
          else external.add(packageName(id));
        }
      }
      return {files:seen.size, external:sorted(external), builtins:sorted(builtins), opaque:sorted(opaque), missing:sorted(missing)};
    };
    entries[key] = {initial:visit(false), reachable:visit(true)};
  }
  // Also count dependencies referenced only by packed workers or other non-entry code.
  const deps = Object.keys(manifest.dependencies ?? {}).sort();
  for (const dep of deps) origins[dep] = [];
  for (const file of (deps.length ? [...files].filter(code).sort() : [])) {
    for (const id of new Set(imports(file).map(e=>e.id).filter(Boolean).map(packageName))) {
      if (Object.hasOwn(origins,id)) origins[id].push(file);
    }
  }
  return {entries, origins};
}
export function boundaryFailures(manifest, report, baseline) {
  const failures = [], name = manifest.name;
  const browser = name==='agentscape3d' ? Object.keys(report.entries) :
    name==='agentscape3d-engine' ? Object.keys(report.entries).filter(k=>/^\.#(?:browser|import|default)$/.test(k)) : [];
  if (name==='agentscape3d' && (Object.keys(manifest.dependencies??{}).length ||
      sorted(Object.keys(manifest.peerDependencies??{})).join(',')!=='three')) failures.push('Core requires only the host three peer');
  for (const key of baseline.entries) if (!report.entries[key]) failures.push('Removed public entry: '+key);
  for (const dependency of Object.keys(manifest.dependencies??{})) {
    if (!baseline.deps.includes(dependency)) failures.push('New install dependency requires explicit budget review: '+dependency);
  }
  for (const [key,{reachable}] of Object.entries(report.entries)) {
    for (const edge of reachable.missing) failures.push(key+' missing packed import: '+edge);
    if (browser.includes(key)) {
      for (const id of reachable.builtins) failures.push(key+' reaches Node builtin '+id);
      for (const id of reachable.external) {
        if (id.startsWith('@modelcontextprotocol/') || ['sharp','rolldown'].includes(id)) failures.push(key+' reaches server dependency '+id);
        if (name==='agentscape3d' && id!=='three') failures.push('Core reaches '+id);
      }
    }
  }
  return failures;
}
