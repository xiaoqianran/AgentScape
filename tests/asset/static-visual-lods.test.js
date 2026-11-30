import {Document,Primitive,WebIO} from '@gltf-transform/core';
import {describe,expect,it,vi} from 'vitest';
import * as THREE from 'three';
import {AssetCompiler} from '../../modules/asset/production/compiler/AssetCompiler.js';
import {createAssetGLTFIO} from '../../modules/asset/production/compiler/gltfIO.js';
import {assetDigest} from '../../modules/asset/model/AssetInputContracts.js';

async function fixture({segments=32,mode=Primitive.Mode.TRIANGLES,morph=false}={}){
  const doc=new Document(),buffer=doc.createBuffer(),scene=doc.createScene('original');
  doc.getRoot().setDefaultScene(scene);
  const geom=new THREE.PlaneGeometry(10,10,segments,segments);
  const accessor=(name,type,array)=>doc.createAccessor(name).setType(type).setArray(array).setBuffer(buffer);
  const material=doc.createMaterial('stone').setBaseColorFactor([.5,.4,.3,1]);
  const prim=doc.createPrimitive().setMode(mode)
    .setAttribute('POSITION',accessor('p','VEC3',geom.attributes.position.array))
    .setAttribute('NORMAL',accessor('n','VEC3',geom.attributes.normal.array))
    .setAttribute('TEXCOORD_0',accessor('uv','VEC2',geom.attributes.uv.array))
    .setIndices(accessor('i','SCALAR',geom.index.array)).setMaterial(material);
  if(morph)prim.addTarget(doc.createPrimitiveTarget().setAttribute('POSITION',accessor('morph','VEC3',new Float32Array(geom.attributes.position.array.length))));
  scene.addChild(doc.createNode('surface').setTranslation([3,0,2]).setMesh(doc.createMesh('surface').addPrimitive(prim)));
  geom.dispose();
  return new WebIO().writeBinary(doc);
}

describe('Static visual LOD compilation',()=>{
  it('makes smaller standalone GLBs while preserving the original, material and node transform',async()=>{
    const bytes=await fixture(), before=bytes.slice(), put=vi.fn();
    const compiler=new AssetCompiler({store:{put}});
    const result=await compiler.compileVisualLods({bytes,ratios:[.5,.2]});
    expect(bytes).toEqual(before);
    expect(result.originalBytes).not.toBe(bytes);
    expect(result.originalBytes).toEqual(bytes);
    expect(result.sourceHash).toBe(await assetDigest(bytes));
    expect(result.sourceTriangles).toBe(2048);
    expect(result.levels[0].status).toBe('generated');
    expect(result.levels[0].triangles).toBeLessThan(2048);
    expect(result.levels[0].byteLength).toBeLessThan(bytes.byteLength);
    let count=2048;
    for(const level of result.levels.filter(l=>l.status==='generated')){
      expect(level.triangles).toBeLessThan(count);count=level.triangles;
      expect(level.hash).toBe(await assetDigest(level.bytes));
      const doc=await createAssetGLTFIO().readBinary(level.bytes);
      expect(doc.getRoot().listNodes()[0].getTranslation()).toEqual([3,0,2]);
      expect(doc.getRoot().listMaterials()[0].getName()).toBe('stone');
      const p=doc.getRoot().listMeshes()[0].listPrimitives()[0];
      expect(p.getIndices().getCount()/3).toBe(level.triangles);
      expect(p.getAttribute('TEXCOORD_0')).not.toBeNull();
    }
    expect(put).not.toHaveBeenCalled();
  });
  it('rejects ambiguous or unsafe input and skips reductions it cannot make',async()=>{
    const compiler=new AssetCompiler();
    const bytes=await fixture({segments:1});
    await expect(compiler.compileVisualLods({bytes,ratios:[.2,.5]})).rejects.toMatchObject({code:'LOD_OPTIONS_INVALID'});
    const tiny=await compiler.compileVisualLods({bytes});
    expect(tiny.levels.every(l=>l.status==='skipped')).toBe(true);
    await expect(compiler.compileVisualLods({bytes:await fixture({mode:Primitive.Mode.LINES})})).rejects.toMatchObject({code:'LOD_TRIANGLES_REQUIRED'});
    await expect(compiler.compileVisualLods({bytes:await fixture({morph:true})})).rejects.toMatchObject({code:'LOD_STATIC_ONLY'});
  });
});
