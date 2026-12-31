import { describe,it,expect } from 'vitest';
import * as THREE from 'three';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { creativeGeneratorEntries } from '../../modules/asset/creative/generatorEntries.js';
import { createCreativeArchway, buildCreativeArchwayGLB, compileCreativeArchway } from '../../application/creative/archwayGenerator.js';
import { createHeadlessGLTFLoader } from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import { installHeadlessAssetIO } from '../../apps/mcp-server/HeadlessAssetIO.js';
import { openScene } from '../../application/scene/SceneFacade.js';
import { disposeObject3D } from '../../modules/rendering/disposeObject3D.js';
import { createAssetGLTFIO } from '../../modules/asset/production/compiler/gltfIO.js';

describe('creative architecture generator',()=>{
  it('uses current Three.js for an actual opening with dimensions and PBR',()=>{
    expect(creativeGeneratorEntries[0].source.license).toBe('Apache-2.0');
    for(const profile of ['semicircular','segmental']){
      const obj=createCreativeArchway({profile,span:2,height:3,pierWidth:0.3,crownHeight:0.4,depth:0.5,keystone:false,impost:false});
      try {
        obj.updateMatrixWorld(true);
        const bounds=new THREE.Box3().setFromObject(obj);
        expect(bounds.getSize(new THREE.Vector3()).toArray()).toEqual(expect.arrayContaining([expect.closeTo(2.6), expect.closeTo(3.4),expect.closeTo(0.5)]));
        const cast=(x,y)=>new THREE.Raycaster(new THREE.Vector3(x,y,2),new THREE.Vector3(0,0,-1)).intersectObject(obj,true).length;
        expect(cast(0,1.2)).toBe(0);
        expect(cast(1.15,1.2)).toBeGreaterThan(0);
        expect(cast(0,3.2)).toBeGreaterThan(0);
      } finally { disposeObject3D(obj); }
    }
    for(const p of [{span:Infinity},{span:0.1},{profile:'mist'},{unknown:1},{color:'javascript:x'},null])
      expect(()=>createCreativeArchway(p)).toThrow();
  });
  it('produces embedded GLB and compiles it through existing visual admission',async()=>{
    installHeadlessAssetIO();
    const bytes=await buildCreativeArchwayGLB({span:2,profile:'segmental'});
    const gltf=await createAssetGLTFIO().readBinary(bytes);
    expect(gltf.getRoot().listMaterials().length).toBe(2);
    expect(gltf.getRoot().listMaterials()[0].getRoughnessFactor()).toBeCloseTo(.87);
    const assets=createAssetModule({manifests:{},manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()});
    const generated=await compileCreativeArchway(assets,{span:2,profile:'segmental'});
    expect(generated.manifest.capabilityLevel).toBe('visual');
    expect(generated.manifest.actions).toEqual([]);
    const scene=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Architecture',environment:{type:'builtin',id:'monument-hall'},objects:[]},assetModule:assets});
    try {
      await scene.addModel({id:'arch',asset:generated.asset,level:'visual'});
      expect(scene.observe().objects[0]).toMatchObject({id:'arch',physicsRegistered:false});
      const differentlySized=await compileCreativeArchway(assets,{span:3,profile:'segmental'});
      expect(differentlySized.asset).not.toBe(generated.asset);
    }finally { scene.close(); }
  },30000);
});
