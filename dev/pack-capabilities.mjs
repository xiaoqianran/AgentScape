// Local preview archives only; never publishes or installs anything.
import {execFileSync} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=resolve(import.meta.dirname,'..');
const folders={
  runtime:'sdk/runtime',
  rapier:'sdk/providers/rapier',
  jolt:'sdk/providers/jolt',
  recast:'sdk/providers/recast',
  gaussian:'sdk/gaussian',
  'asset-compiler':'sdk/asset-compiler',
  'mcp-server':'sdk/mcp-server'
};

export function capabilitySelection(names) {
  const selected=new Set(names.length?names:['runtime']);
  for(const name of selected) if(!Object.hasOwn(folders,name)) throw Error('Unknown capability: '+name);
  if(['rapier','jolt','recast'].some(name=>selected.has(name)))selected.add('runtime');
  return Object.keys(folders).filter(name=>selected.has(name));
}

export function packCapabilities(names,destination) {
  const npm=process.env.npm_execpath;
  if(!npm)throw Error('Run npm run sdk:pack:capabilities');
  const selected=capabilitySelection(names);
  const output=resolve(destination);
  mkdirSync(output,{recursive:true});
  return selected.map(id=>{
    const [pack]=JSON.parse(execFileSync(process.execPath,[npm,'pack','--json','--pack-destination',output],{
      cwd:resolve(root,folders[id]),encoding:'utf8',stdio:['ignore','pipe','inherit']
    }));
    return {id,name:pack.name,version:pack.version,archive:resolve(output,pack.filename),packedBytes:pack.size};
  });
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [flag,destination,...names]=process.argv.slice(2);
  if(flag!=='--out'||!destination)throw Error('Usage: npm run sdk:pack:capabilities -- --out DIRECTORY [runtime rapier jolt recast gaussian asset-compiler mcp-server]');
  console.log(JSON.stringify(packCapabilities(names,destination),null,2));
}
