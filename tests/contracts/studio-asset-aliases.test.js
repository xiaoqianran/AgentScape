import { afterEach, describe, expect, test } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { startStudio, studioAssetAliasManifest, studioAssetAliasRules } from '../../sdk/studio/cli.mjs';
import { deduplicateStudioAssets } from '../../dev/deduplicateStudioAssets.mjs';

const fixtureAliases={
  '/assets/player-anime.glb':'/assets/player-anime-Abcd1234.glb',
  '/assets/player-motion-library.glb':'/assets/player-motion-library-Efgh5678.glb',
  '/basis/basis_transcoder.wasm':'/assets/basis_transcoder-Ijkl9012.wasm'
};
let site, server;
const path=url=>resolve(site,url.slice(1));
async function fixture(){
  site=await mkdtemp(resolve(tmpdir(),'studio-asset-aliases-'));
  await mkdir(path('/assets')); await mkdir(path('/basis'));
  for(const [legacy,canonical] of Object.entries(fixtureAliases)){
    await writeFile(path(legacy),legacy);
    await writeFile(path(canonical),legacy);
  }
}
afterEach(async()=>{
  if(server)await new Promise((done,fail)=>server.close(error=>error?fail(error):done()));
  server=null;
  if(site)await rm(site,{recursive:true,force:true});
  site=null;
});

describe('Studio asset alias delivery',()=>{
  test('only generated legacy aliases share the canonical bytes, MIME and HEAD size',async()=>{
    await fixture();
    await deduplicateStudioAssets(site);
    expect(JSON.parse(await readFile(resolve(site,studioAssetAliasManifest),'utf8'))).toEqual(fixtureAliases);
    const instance=await startStudio({siteRoot:site,port:0});server=instance.server;
    const base='http://127.0.0.1:'+instance.port;
    for(const [legacy,canonical] of Object.entries(fixtureAliases)){
      await expect(access(path(legacy))).rejects.toThrow();
      const [old,current,head]=await Promise.all([
        fetch(base+legacy+'?cached=1'),fetch(base+canonical),fetch(base+legacy,{method:'HEAD'})
      ]);
      expect(old.status).toBe(200); expect(current.status).toBe(200);expect(head.status).toBe(200);
      expect(old.headers.get('content-type')).toBe(current.headers.get('content-type'));
      expect(head.headers.get('content-length')).toBe(current.headers.get('content-length'));
      expect(await old.text()).toBe(legacy); expect(await current.text()).toBe(legacy);
      expect(await head.text()).toBe('');
    }
    expect((await fetch(base+'/assets/missing.glb')).status).toBe(404);
  });
  test('existing static dist without manifest still serves old files',async()=>{
    await fixture();
    const instance=await startStudio({siteRoot:site,port:0});server=instance.server;
    const url='http://127.0.0.1:'+instance.port+'/assets/player-anime.glb';
    expect(await (await fetch(url)).text()).toBe('/assets/player-anime.glb');
  });
  test('mismatch or ambiguous fingerprints fail before deleting anything',async()=>{
    await fixture();
    const wasm=fixtureAliases['/basis/basis_transcoder.wasm'];
    await writeFile(path(wasm),'wrong');
    await expect(deduplicateStudioAssets(site)).rejects.toThrow('STUDIO_ASSET_ALIAS_MISMATCH');
    for(const name of Object.keys(studioAssetAliasRules))await access(path(name));
    await writeFile(path(wasm),'/basis/basis_transcoder.wasm');
    await writeFile(path('/assets/player-anime-zzzzzzzz.glb'),'/assets/player-anime.glb');
    await expect(deduplicateStudioAssets(site)).rejects.toThrow('STUDIO_ASSET_ALIAS_AMBIGUOUS');
    for(const name of Object.keys(studioAssetAliasRules))await access(path(name));
  });
  test('rejects a manifest that would rewrite non-allowlisted targets',async()=>{
    await fixture();
    await writeFile(resolve(site,studioAssetAliasManifest),JSON.stringify({...fixtureAliases,'/assets/player-anime.glb':'/../secret.glb'}));
    await expect(startStudio({siteRoot:site,port:0})).rejects.toThrow('INVALID_STUDIO_ASSET_ALIASES');
  });
});
