import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {createCreativeThreeLiveKitObject as create,buildCreativeThreeLiveKitGLB as build} from '../../application/creative/threeLiveKitGenerators.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {disposeObject3D} from '../../modules/rendering/disposeObject3D.js';
import {createAssetGLTFIO} from '../../modules/asset/production/compiler/gltfIO.js';

describe('original Three-Live 2.0.1 kit providers',()=>{
  it('normalizes original window bounds, keeps sash/frame nodes and distinct poses',async()=>{
    const closed=await create('three-live.window',{style:'casement',openFraction:0});
    const opened=await create('three-live.window',{style:'casement',openFraction:.6});
    try{
      for(const o of [closed,opened]){
        expect(o.getObjectByName('CreativeWindow_frame')).toBeTruthy();
        expect(o.getObjectByName('CreativeWindow_sash0_mesh')).toBeTruthy();
        o.traverse(n=>{if(n.isMesh){
          expect(n.geometry).toBeInstanceOf(THREE.BufferGeometry);
          expect(n.geometry.boundingBox).toBeInstanceOf(THREE.Box3);
          expect(n.geometry.clone().boundingBox).toBeInstanceOf(THREE.Box3);
        }});
      }
      expect(new THREE.Box3().setFromObject(opened).getSize(new THREE.Vector3()).z).toBeGreaterThan(new THREE.Box3().setFromObject(closed).getSize(new THREE.Vector3()).z);
    }finally{disposeObject3D(closed);disposeObject3D(opened);}
  });
  it('exports distinct reproducible GLBs and admits them through the existing asset module',async()=>{
    const restore=installHeadlessAssetIO();
    try{
      const assets=createAssetModule({gltfLoader:createHeadlessGLTFLoader()});
      for(const [id,p] of [
        ['three-live.window',{openFraction:.4}],
        ['three-live.roof',{style:'hip',width:6,depth:8}],
        ['three-live.lamp',{mount:'arc',height:2.05}]
      ]){
        const bytes=await build(id,p);
        const doc=await createAssetGLTFIO().readBinary(bytes);
        expect(doc.getRoot().listMeshes().length).toBeGreaterThan(0);
        if(id==='three-live.lamp')expect(doc.getRoot().listMaterials().length).toBeGreaterThan(1);
        expect((await assets.importGLB({bytes})).asset).toBeDefined();
        expect(Buffer.compare(bytes,await build(id,p))).toBe(0);
      }
      expect(Buffer.compare(await build('three-live.roof',{style:'gable'}),await build('three-live.roof',{style:'hip'}))).not.toBe(0);
    }finally{restore?.()}
  },15000);
  it('rejects unknown or nonfinite parameters before executing a kit',async()=>{
    await expect(create('three-live.window',{style:'not-a-style'})).rejects.toThrow(/PARAMETER_INVALID/);
    await expect(create('three-live.roof',{width:Infinity})).rejects.toThrow(/PARAMETER_INVALID/);
    await expect(create('three-live.lamp',{source:'http://example.com'})).rejects.toThrow(/PARAMETER_UNKNOWN/);
  });
});
