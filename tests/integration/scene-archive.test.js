import {it,expect,vi} from 'vitest';
import {zipSync,unzipSync,strFromU8,strToU8} from 'three/addons/libs/fflate.module.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage,convertScenePackageToArchive} from '../../application/scene/ScenePackage.js';
import {buildCreativeAsset} from '../../application/creative/CreativeAssets.js';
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
