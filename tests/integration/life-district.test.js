import {it,expect} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {assetManifests} from '../../modules/asset/registry/manifests/index.js';
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';
import {createDistrictProject} from '../../apps/life/district.js';

it('loads the district lamp without registering unrequested assets and restores its exact identity',async()=>{
 const scene=await openScene({project:createDistrictProject()});
 try {
   expect(scene.inspectPhysics({id:'shop_lamp'})).toMatchObject({bodyType:'dynamic'});
   const bundle=(await scene.save()).value;
   const reopened=await openScenePackage(bundle);
   try {expect(reopened.inspectPhysics({id:'shop_lamp'}).position).toEqual(scene.inspectPhysics({id:'shop_lamp'}).position);}
   finally{reopened.close();}
   const {desk_lamp,...previous}=assetManifests;
   bundle.lock.builtins=await assetDigest(new TextEncoder().encode(canonicalAssetJson(previous)));
   await expect(openScenePackage(bundle)).rejects.toThrow('PROJECT_INTEGRITY_MISMATCH');
 }finally{scene.close();}
},30000);

it('keeps locked archives made before the append-only lamp asset readable',async()=>{
 const project=createDistrictProject();
 project.objects=project.objects.filter(item=>item.id!=='shop_lamp');
 const scene=await openScene({project});
 try{
   const bundle=(await scene.save()).value;
   const {desk_lamp,...previous}=assetManifests;
   bundle.lock.builtins=await assetDigest(new TextEncoder().encode(canonicalAssetJson(previous)));
   const reopened=await openScenePackage(bundle);
   try {expect(reopened.observe({limit:50}).objects.some(x=>x.id==='life_player')).toBe(true);}
   finally{reopened.close();}
 }finally{scene.close();}
},30000);
