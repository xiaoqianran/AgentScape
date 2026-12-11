import * as THREE from 'three';
import {it,expect} from 'vitest';
import {StaticMeshMerge} from '../../modules/rendering/StaticMeshMerge.js';
it('batches compatible leaves without replacing originals, and restores on errors or edits',()=>{
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),material=new THREE.MeshBasicMaterial();
 const objects=Array.from({length:4},(_,i)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(),material);m.position.set(i*2,0,-5);scene.add(m);return m;});
 // BoxGeometry includes material groups, remove them for same-material explicit static admission.
 for(const o of objects)o.geometry.clearGroups();
 const geometries=objects.map(o=>o.geometry),batch=new StaticMeshMerge(scene,objects,{maxBatchMeshes:4});
 try{
  expect(batch.diagnostics()).toMatchObject({batches:1,sources:4});
  expect(()=>batch.render(camera,()=>{expect(objects.every(o=>!o.visible)).toBe(true);expect(scene.children.length).toBe(5);throw Error('draw failed');})).toThrow('draw failed');
  expect(objects.every(o=>o.visible)).toBe(true);expect(scene.children.length).toBe(4);
  expect(objects.map(o=>o.geometry)).toEqual(geometries);
  objects[0].position.x+=.1;
  batch.render(camera,()=>expect(objects.every(o=>o.visible)).toBe(true));
  expect(batch.diagnostics()).toMatchObject({lastDrawsSaved:0,fallbackBatches:1});
  objects[0].position.x-=.1;
  objects[1].geometry.attributes.position.needsUpdate=true;
  batch.render(camera,()=>expect(objects.every(o=>o.visible)).toBe(true));
  expect(batch.diagnostics().fallbackBatches).toBe(1);
 }finally{batch.dispose();for(const o of objects)o.geometry.dispose();material.dispose();}
 expect(batch.diagnostics().extraBytes).toBe(0);
});
