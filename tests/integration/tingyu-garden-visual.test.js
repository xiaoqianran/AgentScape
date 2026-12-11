import {it,expect,vi} from 'vitest';
import * as T from 'three';
import {batchStaticMeshes,createPondReflection} from '../../examples/tingyu-garden/visual.js';

it('batches in editable root space without consuming excluded collision meshes',()=>{
 const scene=new T.Scene(),root=new T.Group(),nested=new T.Group();
 root.position.set(5,1,-3);root.rotation.y=.6;scene.add(root);
 nested.position.set(2,0,1);nested.rotation.z=.3;root.add(nested);
 const mat=new T.MeshStandardMaterial(),a=new T.Mesh(new T.BoxGeometry(1,2,1),mat),b=new T.Mesh(new T.BoxGeometry(2,1,1),mat),collider=new T.Mesh(new T.BoxGeometry(.5,.5,.5),mat);
 a.position.set(-1,2,0);b.position.set(3,1,2);nested.add(a,b);root.add(collider);
 scene.updateMatrixWorld(true);
 const expected=new T.Box3().setFromObject(root);
 batchStaticMeshes(T,root,new Set([collider]));
 const merged=root.children.find(o=>o.isMesh&&o!==collider);
 expect(merged).toBeDefined();
 expect(collider.parent).toBe(root);
 expect(nested.children).toHaveLength(0);
 expect(merged.geometry.index.count).toBe(72);
 const bounds=new T.Box3().setFromObject(root,true);
 // Box3 precise bounds can be tighter than the default world AABB for rotated meshes.
 const preciseExpected=new T.Box3().setFromObject(collider,true).union(new T.Box3().setFromBufferAttribute(merged.geometry.attributes.position).applyMatrix4(root.matrixWorld));
 expect(bounds.min.x).toBeGreaterThanOrEqual(expected.min.x-1e-5);
 expect(bounds.max.x).toBeLessThanOrEqual(expected.max.x+1e-5);
 expect(bounds.isEmpty()).toBe(false);
 expect(preciseExpected.containsBox(bounds)).toBe(true);
 merged.geometry.dispose();collider.geometry.dispose();mat.dispose();
});

it('refreshes reflection on camera, resize and explicit scene changes, restores renderer state',()=>{
 const scene=new T.Scene(),water=new T.Mesh(new T.PlaneGeometry(4,4),new T.MeshBasicMaterial());
 water.rotation.x=-Math.PI/2;scene.add(water);
 const camera=new T.PerspectiveCamera(45,1.5,.1,100);camera.position.set(0,4,8);camera.lookAt(0,0,0);
 let current=null;const renderer={domElement:{width:900,height:600},shadowMap:{autoUpdate:true},xr:{enabled:true},getRenderTarget:()=>current,setRenderTarget:t=>{current=t},clear:vi.fn(),render:vi.fn(()=>expect(water.visible).toBe(false))};
 const u={reflectionMap:{value:null},reflectionMatrix:{value:new T.Matrix4()},reflectionReady:{value:0}};
 const r=createPondReflection(T,renderer,water,u);
 try{
  r.render(scene,camera);expect(r.passes).toBe(1);expect(u.reflectionReady.value).toBe(1);expect(current).toBeNull();expect(water.visible).toBe(true);expect(renderer.xr.enabled).toBe(true);
  r.render(scene,camera);expect(r.passes).toBe(1);
  renderer.domElement.width=1200;renderer.domElement.height=800;r.render(scene,camera);expect(r.passes).toBe(2);
  camera.position.x=1;camera.lookAt(0,0,0);r.render(scene,camera);expect(r.passes).toBe(3);
  r.invalidate();r.render(scene,camera);expect(r.passes).toBe(4);
  camera.position.y=-4;camera.lookAt(0,0,0);r.render(scene,camera);expect(u.reflectionReady.value).toBe(0);
  camera.position.y=4;camera.lookAt(0,0,0);r.render(scene,camera);expect(r.passes).toBe(5);expect(u.reflectionReady.value).toBe(1);
  r.invalidate();renderer.render.mockImplementationOnce(()=>{throw Error('render failure')});
  expect(()=>r.render(scene,camera)).toThrow('render failure');expect(water.visible).toBe(true);expect(current).toBeNull();expect(renderer.shadowMap.autoUpdate).toBe(true);
 }finally{r.dispose();water.geometry.dispose();water.material.dispose();}
});
