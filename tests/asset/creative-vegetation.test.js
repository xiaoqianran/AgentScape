import {describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {creativeVegetationEntries} from '../../modules/asset/creative/vegetationEntries.js';
import {createCreativeTree,buildCreativeTreeGLB,compileCreativeTree} from '../../application/creative/treeGenerator.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {disposeObject3D} from '../../modules/rendering/disposeObject3D.js';
import {createAssetGLTFIO} from '../../modules/asset/production/compiler/gltfIO.js';

const fingerprint=tree=>{
 const h=createHash('sha256');
 tree.traverse(mesh=>{if(mesh.isMesh){
  for(const key of ['position','normal','uv','color'])h.update(Buffer.from(mesh.geometry.attributes[key].array.buffer));
  h.update(Buffer.from(mesh.geometry.index.array.buffer));
 }});
 return h.digest('hex');
};
describe('creative vegetation',()=>{
 it('validates parameters and generates genuine tapered branches and polygon foliage with repeatable seeds',()=>{
  expect(creativeVegetationEntries[0].source).toMatchObject({license:'MIT'});
  const args={form:'broadleaf',seed:42,height:4,spread:3.5,branchCount:6,leafDensity:12};
  const a=createCreativeTree(args),b=createCreativeTree(args),c=createCreativeTree({...args,seed:43}),d=createCreativeTree({...args,form:'conifer'}),e=createCreativeTree({...args,form:'shrub'});
  try{
   expect(fingerprint(a)).toBe(fingerprint(b));
   expect(new Set([fingerprint(a),fingerprint(c),fingerprint(d),fingerprint(e)]).size).toBe(4);
   for(const tree of [a,b,c,d,e]){
    const bounds=new THREE.Box3().setFromObject(tree),size=bounds.getSize(new THREE.Vector3());
    expect(size.y).toBeCloseTo(4);expect(bounds.min.y).toBeCloseTo(0);expect(Math.max(size.x,size.z)).toBeCloseTo(3.5);
    expect(tree.children.map(m=>m.name)).toEqual(['Branches','Leaves']);
    for(const mesh of tree.children){
     expect(mesh.material.isMeshStandardMaterial).toBe(true);expect(mesh.material.vertexColors).toBe(true);
     expect(mesh.geometry.index.count/3).toBeGreaterThan(1000);
     for(const name of ['position','normal','uv','color'])expect(mesh.geometry.attributes[name].array.every(Number.isFinite)).toBe(true);
     expect(mesh.geometry.index.array.every(i=>i<mesh.geometry.attributes.position.count)).toBe(true);
    }
   }
  }finally{for(const t of [a,b,c,d,e])disposeObject3D(t);}
  for(const bad of [{seed:1.1},{branchCount:13},{leafDensity:0},{form:'other'},{height:Infinity},{foo:0},null])
   expect(()=>createCreativeTree(bad)).toThrow();
 });

 it('uses native exporter + compiler and persists the actual generated tree in a visual scene bundle',async()=>{
  installHeadlessAssetIO();
  const options={seed:42,form:'broadleaf',height:35,spread:25,branchCount:4,leafDensity:8};
  const tall=createCreativeTree(options);const bounds=new THREE.Box3().setFromObject(tall).getSize(new THREE.Vector3());expect(bounds.y).toBeCloseTo(35);expect(Math.max(bounds.x,bounds.z)).toBeCloseTo(25);disposeObject3D(tall);
  const bytes=await buildCreativeTreeGLB(options);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(createHash('sha256').update(await buildCreativeTreeGLB(options)).digest('hex'));
  const document=await createAssetGLTFIO().readBinary(bytes);
  expect(document.getRoot().listMaterials().map(m=>m.getName()).sort()).toEqual(['Bark','Foliage']);
  const meshes=document.getRoot().listMeshes();expect(meshes).toHaveLength(2);
  for(const mesh of meshes)expect(mesh.listPrimitives()[0].getAttribute('COLOR_0')).toBeTruthy();
  const assets=createAssetModule({manifests:{},manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()});
  const compiled=await compileCreativeTree(assets,options);
  expect(compiled.manifest.capabilityLevel).toBe('visual');expect(compiled.manifest.actions).toEqual([]);
  const scene=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Forest',environment:{type:'builtin',id:'monument-hall'},objects:[]},assetModule:assets});
  let reopened;
  try{
   const result=await scene.addModel({id:'tree',asset:compiled.asset,level:'visual'});
   expect(result.status).toBe('succeeded');
   expect(scene.observe().objects[0]).toMatchObject({id:'tree',physicsRegistered:false});
   const alternate=await compileCreativeTree(assets,{...options,seed:43});
   expect(alternate.asset).not.toBe(compiled.asset);
   reopened=await openScenePackage(JSON.stringify((await scene.save()).value));
   expect(reopened.observe().objects[0]).toMatchObject({id:'tree',physicsRegistered:false});
  }finally{reopened?.close();scene.close();}
 },30000);
});
