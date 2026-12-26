import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { studioAssetAliasManifest, studioAssetAliasRules } from '../sdk/studio/cli.mjs';

// Preserve all compatibility files in the generic Vite dist for static hosts.
// The standalone npm archive can store one copy because its CLI serves aliases.
export async function deduplicateStudioAssets(site){
  const root=site instanceof URL?fileURLToPath(site):site;
  const candidates=(await readdir(resolve(root,'assets'))).map(name=>'/assets/'+name);
  const aliases={};
  for(const [legacy,pattern] of Object.entries(studioAssetAliasRules)){
    const matches=candidates.filter(name=>pattern.test(name));
    if(matches.length!==1)throw new Error('STUDIO_ASSET_ALIAS_AMBIGUOUS: '+legacy);
    const [target]=matches;
    const [original,canonical]=await Promise.all([legacy,target].map(name=>readFile(resolve(root,name.slice(1)))));
    if(!original.equals(canonical))throw new Error('STUDIO_ASSET_ALIAS_MISMATCH: '+legacy);
    aliases[legacy]=target;
  }
  // Validate the entire set before deleting any duplicate.
  await writeFile(resolve(root,studioAssetAliasManifest),JSON.stringify(aliases)+'\n');
  for(const legacy of Object.keys(aliases))await unlink(resolve(root,legacy.slice(1)));
}
