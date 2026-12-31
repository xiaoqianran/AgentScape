import {readFile} from 'node:fs/promises';
import {it,expect} from 'vitest';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {buildCreativeAsset,loadCreativeAsset} from '../../application/creative/CreativeAssets.js';
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';

const assets=()=>createAssetModule({volatile:true,manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()});
const ray=world=>world.physics.raycast([0,1.2,1.5],[0,1.2,-1.5]);
const step=(scene,n)=>{for(let i=0;i<n;i++)scene.step();};

it('retains real 1K assets, portable geometry and independent physical door after reopen',async()=>{
  installHeadlessAssetIO();
  const scene=await openScene({assetModule:assets(),project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Creative integration',environment:{type:'builtin',id:'monument-hall'},objects:[{id:'door',asset:'builtin://house_door',level:'interactive'}]}});
  let reopened;
  try {
    await scene.addModel({id:'arch',asset:await buildCreativeAsset('three-live.archway',{span:2,height:2.6}),level:'visual'});
    const input=await loadCreativeAsset('poly-haven/rock-moss-set-01',{readBytes:r=>readFile(new URL('../../public'+r.url,import.meta.url))});
    // This used to fail at headless's artificial 256x256 decode limit.
    await scene.addModel({id:'rocks',asset:input,level:'visual',position:[3,0,0]});
    const world=managedHostWorld(scene);
    step(scene,30);
    expect(world.physics.solverEnabled).toBe(true);
    expect(ray(world)).toMatchObject({id:'door',part:'door'});
    expect(scene.observe().objects.find(x=>x.id==='rocks').physicsRegistered).toBe(false);
    expect(world.physics.setArticulationTarget('door','door',1.45)).toBe(true);
    step(scene,300);
    expect(world.physics.getArticulationState('door','door').coordinate).toBeCloseTo(1.45,3);
    expect(ray(world)).toBeNull();
    const bundle=(await scene.save()).value;
    expect(bundle.assets.length).toBe(2);
    reopened=await openScenePackage(JSON.stringify(bundle),{assetModule:assets()});
    const fresh=managedHostWorld(reopened);
    expect(fresh.physics.getArticulationState('door','door').coordinate).toBeCloseTo(1.45,2);
    expect(ray(fresh)).toBeNull();
    expect(reopened.observe().objects.find(x=>x.id==='rocks').physicsRegistered).toBe(false);
    expect(fresh.physics.setArticulationTarget('door','door',0)).toBe(true);
    step(reopened,300);
    expect(ray(fresh)).toMatchObject({id:'door',part:'door'});
    const resaved=(await reopened.save()).value;
    expect(resaved.assets.map(x=>x.sha256).sort()).toEqual(bundle.assets.map(x=>x.sha256).sort());
    // Preserve strict malformed base64 rejection even with a recomputed envelope hash.
    const invalid=structuredClone(bundle);
    invalid.assets[0].bytes='AAAA=AAA';
    invalid.lock.content=await assetDigest(new TextEncoder().encode(canonicalAssetJson({project:invalid.project,snapshot:invalid.snapshot,assets:invalid.assets,...(invalid.style?{style:invalid.style}:{}),...(invalid.editable!==undefined?{editable:invalid.editable}:{})})));
    await expect(openScenePackage(invalid,{assetModule:assets()})).rejects.toThrow('INVALID_RESOURCE_ENCODING');
  } finally {reopened?.close();scene.close();}
},30000);
