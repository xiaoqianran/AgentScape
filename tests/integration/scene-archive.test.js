import {it,expect,vi} from 'vitest';
import {zipSync,unzipSync,strFromU8,strToU8} from 'three/addons/libs/fflate.module.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage,convertScenePackageToArchive} from '../../application/scene/ScenePackage.js';
import {readFile} from 'node:fs/promises';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {buildCreativeAsset,loadCreativeAsset} from '../../application/creative/CreativeAssets.js';
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';

const assetModule=()=>createAssetModule({volatile:true,manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()});
const options=()=>({assetModule:assetModule()});
const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Binary archive',environment:{type:'builtin',id:'monument-hall'},objects:[]};
const read=bytes=>{const entries=unzipSync(bytes);return {entries,manifest:JSON.parse(strFromU8(entries['world.json']))};};
const assetPath=hash=>'assets/'+hash+'.glb';

it('exports raw GLB, opens ZIP and legacy JSON, imports transactionally and rejects corruption',async()=>{
  installHeadlessAssetIO();
  const scene=await openScene({project,...options()});let reopened,legacy,target;
  try {
    const input=await buildCreativeAsset('three-live.archway',{span:2,height:2.6});
    await scene.addModel({id:'arch',asset:input,level:'visual'});
    const saved=(await scene.save()).value;
    // Make sure the new export never generates Base64.
    const spy=vi.spyOn(globalThis,'btoa').mockImplementation(()=>{throw new Error('Base64 used');});
    let bytes;
    try { bytes=(await scene.saveArchive()).value; } finally { spy.mockRestore(); }
    expect(bytes).toBeInstanceOf(Uint8Array);
    const {entries,manifest}=read(bytes);
    expect(manifest.schemaVersion).toBe(2);
    expect(manifest.assets).toHaveLength(1);
    const asset=manifest.assets[0],path=assetPath(asset.sha256);
    expect(asset).not.toHaveProperty('bytes');
    expect(entries[path].length).toBe(asset.byteLength);
    expect(await assetDigest(entries[path])).toBe(saved.assets[0].sha256);
    expect(strFromU8(entries[path].slice(0,4))).toBe('glTF');
    expect(bytes.length).toBeLessThan(JSON.stringify(saved).length);
    reopened=await openScenePackage(bytes,options());
    legacy=await openScenePackage(JSON.stringify(saved),options());
    expect(reopened.observe().objects).toEqual(legacy.observe().objects);
    const migrated=await convertScenePackageToArchive(JSON.stringify(saved));
    expect(read(migrated).entries[path]).toEqual(entries[path]);
    target=await openScene({project,...options()});
    await target.importProject(new Blob([bytes],{type:'application/zip'}));
    expect(target.observe().objects).toEqual(reopened.observe().objects);
    const corrupted=entries[path].slice();corrupted[corrupted.length-1]^=1;
    await expect(target.importProject(zipSync({...entries,[path]:corrupted}))).rejects.toThrow('RESOURCE_INTEGRITY_MISMATCH');
    expect(target.observe().objects).toEqual(reopened.observe().objects);
    await expect(openScenePackage(zipSync({...entries,'world.json':strToU8(JSON.stringify({...manifest,project:{...manifest.project,name:'tampered'}}))}),options())).rejects.toThrow('PROJECT_INTEGRITY_MISMATCH');
    await expect(openScenePackage(zipSync({'world.json':entries['world.json']}),options())).rejects.toThrow('RESOURCE_INTEGRITY_MISMATCH');
    await expect(openScenePackage(zipSync({...entries,'../escape.glb':entries[path]}),options())).rejects.toThrow('SCENE_ARCHIVE_INVALID');
    // Two independent descriptor identities may refer to identical GLB bytes.
    const extra={...saved.assets[0],id:'duplicate-resource'};
    const duplicate={...saved,assets:[...saved.assets,extra]};
    const {schema,schemaVersion,lock,...payload}=duplicate;
    duplicate.lock={...lock,content:await assetDigest(strToU8(canonicalAssetJson(payload)))};
    const packed=read(await convertScenePackageToArchive(duplicate));
    expect(packed.manifest.assets).toHaveLength(2);
    expect(Object.keys(packed.entries)).toHaveLength(2);
    expect(packed.manifest.assets[0].sha256).toBe(packed.manifest.assets[1].sha256);
  } finally {target?.close();legacy?.close();reopened?.close();scene.close();}
},30000);

it('streams real GLBs one at a time with backpressure and cancellation',async()=>{
  installHeadlessAssetIO();
  const scene=await openScene({project,...options()});
  let reopened;
  try {
    await scene.addModel({id:'arch',asset:await buildCreativeAsset('three-live.archway',{span:2,height:2.6}),level:'visual'});
    const rocks=await loadCreativeAsset('poly-haven/rock-moss-set-01',{readBytes:r=>readFile(new URL('../../public'+r.url,import.meta.url))});
    await scene.addModel({id:'rocks',asset:rocks,level:'visual'});
    const world=managedHostWorld(scene),store=world.assetModule.compiledStore;
    const events=[],chunks=[];let writing=false;
    const get=store.get.bind(store);
    const spy=vi.spyOn(store,'get').mockImplementation(async key=>{events.push('read');return get(key);});
    try {
      const result=await scene.saveArchiveTo({async write(chunk){
        expect(writing).toBe(false);
        writing=true;events.push('write');
        await new Promise(resolve=>setTimeout(resolve,0));
        chunks.push(chunk.slice());writing=false;
      }});
      expect(result.value).toEqual({bytes:chunks.reduce((sum,c)=>sum+c.length,0),resources:2});
    } finally {spy.mockRestore();}
    expect(events.filter(x=>x==='read')).toHaveLength(2);
    expect(events.slice(0,events.lastIndexOf('read'))).toContain('write');
    expect(chunks.length).toBeGreaterThan(5);
    expect(Math.max(...chunks.map(c=>c.length))).toBeLessThanOrEqual(1024*1024);
    reopened=await openScenePackage(new Blob(chunks),options());
    expect(reopened.observe().objects.map(o=>o.id).sort()).toEqual(['arch','rocks']);
    const abort=new AbortController();
    await expect(scene.saveArchiveTo({async write(){abort.abort();}},{signal:abort.signal})).rejects.toThrow('SCENE_ARCHIVE_CANCELLED');
    expect(scene.observe().objects).toHaveLength(2);
  } finally {reopened?.close();scene.close();}
},30000);
