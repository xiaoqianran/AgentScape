// Stage only the source closure of each independently installable Node product.
// Relative paths and import.meta.url stay intact; do not bundle a second copy of Three.
import { readFile, cp, mkdir, rm, lstat } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { dirname, resolve, relative, sep, isAbsolute } from 'node:path';
import { init, parse } from 'es-module-lexer';

const root=resolve(import.meta.dirname,'..');
const entries={
  'mcp-server':['apps/mcp-server/main.mjs','public/assets/cabinet.glb'],
  'code-compiler':['apps/shared/node/WorldCompiler.js'],
  'asset-compiler':['modules/asset/production/compiler/AssetCompiler.js','modules/asset/production/AssetRecipe.js']
};
const name=process.argv[2];
if (!Object.hasOwn(entries,name)) throw new Error('Unknown Node package '+name);
const pkg=resolve(root,'sdk',name), dist=resolve(pkg,'dist');
const manifest=JSON.parse(await readFile(resolve(pkg,'package.json'),'utf8'));
const rootManifest=JSON.parse(await readFile(resolve(root,'package.json'),'utf8'));
const declared={...manifest.dependencies,...manifest.peerDependencies};
// Preserve original relative module identity, changing only the private compiler
// adapter in the slim server. Do not copy production/compiler into its archive.
const overrides=name==='mcp-server' ? new Map([[resolve(root,'modules/asset/production/CompilerModules.js'),resolve(pkg,'optional-compiler.js')]]) : new Map();
const queue=entries[name].map(path=>resolve(root,path)), files=new Set(), used=new Set();
await init;
while(queue.length){
  const file=queue.pop(); if(files.has(file))continue;
  const rel=relative(root,file);
  if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel)||rel.split(sep).includes('node_modules')) throw Error('Invalid source path '+rel);
  files.add(file);
  if(!/\.[cm]?js$/.test(file))continue;
  const source=await readFile(overrides.get(file)??file,'utf8');
  for(const edge of parse(source)[0]){
    if(!edge.n||edge.d===-2)continue; // import.meta or runtime user/resource URL
    if(edge.n.startsWith('.')) {queue.push(resolve(dirname(file),edge.n));continue;}
    if(isBuiltin(edge.n))continue;
    const id=edge.n.split('/').slice(0,edge.n.startsWith('@')?2:1).join('/');
    used.add(id);
    if(!Object.hasOwn(declared,id))throw Error(name+' missing external dependency '+id+' imported from '+rel);
  }
}
for(const [dep,version] of Object.entries(declared)){
  if(!used.has(dep))throw Error(name+' declares unused dependency '+dep);
  const expected=dep==='agentscape3d-asset-compiler'? JSON.parse(await readFile(resolve(root,'sdk/asset-compiler/package.json'),'utf8')).version : rootManifest.dependencies[dep];
  if(expected!==version)throw Error(name+' dependency drift: '+dep);
}
const prev=await lstat(dist).catch(e=>{if(e.code!=='ENOENT')throw e;});
if(prev&&(!prev.isDirectory()||prev.isSymbolicLink()))throw Error('Invalid package output '+dist);
await rm(dist,{recursive:true,force:true});
for(const file of files){
 const dest=resolve(dist,relative(root,file));await mkdir(dirname(dest),{recursive:true});await cp(overrides.get(file)??file,dest);
}
console.error(name+': staged '+files.size+' files; externals: '+[...used].sort().join(', '));
