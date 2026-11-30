import {describe,expect,it} from 'vitest';
import * as THREE from 'three';
import {createAlienFrontier,createTerrainLattice} from '../../modules/world/content/alienFrontier.js';
import {disposeObject3D} from '../../modules/rendering/disposeObject3D.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {NavigationSystem} from '../../modules/world/runtime/systems/NavigationSystem.js';
import {RecastNavigationBackend} from '../../modules/navigation/RecastNavigationBackend.js';
import {createRapierPhysicsSystem} from '../helpers/createRapierPhysicsSystem.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';

describe('Alien frontier terrain', {timeout:60000}, ()=>{
  it('uses the same seeded lattice and normals on every shared boundary',()=>{
    const a=createTerrainLattice({seed:73}),b=createTerrainLattice({seed:73}),c=createTerrainLattice({seed:74});
    expect(a.collider).toEqual(b.collider);
    expect(a.collider.vertices).not.toEqual(c.collider.vertices);
    expect(a.heightAt(0,0)).toBe(0);
    expect(a.collider.indices).toHaveLength(64*64*6);
    const left=a.chunkGeometry(2,3),right=a.chunkGeometry(3,3);
    try {
      for(const key of ['position','normal','color']){
        const l=left.getAttribute(key).array,r=right.getAttribute(key).array;
        for(let z=0;z<=a.segments;z++){
          const i=(z*(a.segments+1)+a.segments)*3,j=z*(a.segments+1)*3;
          expect([...l.slice(i,i+3)]).toEqual([...r.slice(j,j+3)]);
        }
      }
      expect(()=>createTerrainLattice({chunks:13})).toThrow();
      expect(()=>a.heightAt(100,0)).toThrow();
    } finally {left.dispose();right.dispose();}
  });
  it('instantiates only bounded visual batches and releases their instance resources exactly once',()=>{
    const world=createAlienFrontier({streaming:false});
    try {
      const terrainMeshes=world.root.children.filter(n=>n.name.startsWith('Terrain_'));
      expect(terrainMeshes).toHaveLength(64);
      expect(world.lods.length).toBeGreaterThan(50);
      const lod=world.lods[0], [detail,coarse,far]=lod.levels.map(l=>l.object);
      expect(detail.count).toBe(coarse.count);
      expect([...detail.instanceMatrix.array]).toEqual([...coarse.instanceMatrix.array]);
      expect(detail.geometry.index?.count||detail.geometry.attributes.position.count).toBeGreaterThan(coarse.geometry.index?.count||coarse.geometry.attributes.position.count);
      const camera=new THREE.PerspectiveCamera();
      world.root.updateMatrixWorld(true);
      for(const distance of [0,35,100]){
        camera.position.copy(lod.position).add(new THREE.Vector3(distance,0,0));camera.updateMatrixWorld();
        lod.update(camera);
        expect([detail.visible,coarse.visible,far.visible]).toEqual(distance===0?[true,false,false]:distance===35?[false,true,false]:[false,false,true]);
      }
      let disposals=0;
      detail.addEventListener('dispose',()=>disposals++);
      world.dispose();world.dispose();
      expect(disposals).toBe(1);
      expect(world.navigationColliders).toBe(world.colliders);
    } finally {world.dispose();disposeObject3D(world.root);}
  });
  it('streams only selected decoration chunks, keeps shared assets alive, and regenerates the exact same matrices',()=>{
    const world=createAlienFrontier({partitionOptions:{maxChunks:1,maxBytes:36*256,maxStarts:1}});
    const camera=new THREE.PerspectiveCamera();
    try{
      expect(world.lods).toHaveLength(0);
      expect(world.root.getObjectByName('StreamedDecorations').userData.visualDecorationRoot).toBe(true);
      expect(world.root.children.filter(n=>n.name.startsWith('Terrain_'))).toHaveLength(64);
      camera.position.set(-42,5,-42);
      expect(world.updateVisualResidency(camera)).toMatchObject({residentIds:['0:0'],ready:true});
      const lod=world.lods[0],batch=lod.levels[0].object;
      const matrices=Array.from(batch.instanceMatrix.array);
      const sharedGeometry=batch.geometry;
      let batchDisposed=0,geometryDisposed=0;
      batch.addEventListener('dispose',()=>batchDisposed++);
      sharedGeometry.addEventListener('dispose',()=>geometryDisposed++);
      camera.position.set(42,5,42);
      expect(world.updateVisualResidency(camera)).toMatchObject({residentIds:['7:7'],evicted:1});
      expect(lod.parent).toBeNull();
      expect(batchDisposed).toBe(1);expect(geometryDisposed).toBe(0);
      expect(world.lods[0].levels[0].object.geometry).toBe(sharedGeometry);
      camera.position.set(-42,5,-42);
      expect(world.updateVisualResidency(camera)).toMatchObject({residentIds:['0:0'],loaded:3,evicted:2});
      expect(Array.from(world.lods[0].levels[0].object.instanceMatrix.array)).toEqual(matrices);
      world.dispose();world.dispose();
      expect(geometryDisposed).toBe(1);
      expect(world.visualPartition.status()).toMatchObject({resident:0,reservedBytes:0,closed:true});
    } finally {world.dispose();}
  });
  it('bounds default starts per camera frame and never exceeds the residency budget',()=>{
    const world=createAlienFrontier(),camera=new THREE.PerspectiveCamera();
    try{
      camera.position.set(0,8,0);
      expect(world.updateVisualResidency(camera)).toMatchObject({resident:4,loaded:4,ready:false});
      const ready=world.updateVisualResidency(camera,{complete:true});
      expect(ready).toMatchObject({resident:24,ready:true,totalChunks:64});
      expect(ready.reservedBytes).toBeLessThanOrEqual(ready.maxBytes);
      camera.position.set(1000,8,1000);
      expect(world.updateVisualResidency(camera)).toMatchObject({resident:0,reservedBytes:0});
      expect(world.root.children.filter(n=>n.name.startsWith('Terrain_'))).toHaveLength(64);
    }finally{world.dispose();}
  });
  it('uses real Rapier surface contacts and Recast cross-chunk navigation independently of LOD',async()=>{
    const world=createAlienFrontier({chunks:4,scatter:8});
    const near=new THREE.PerspectiveCamera();
    near.position.set(-18,3,0);
    world.updateVisualResidency(near,{complete:true});
    const physics=createRapierPhysicsSystem();
    const navigation=new NavigationSystem({store:new ObjectStore(),physics,nativeEnvironmentColliders:world.navigationColliders,backend:new RecastNavigationBackend()});
    try {
      await physics.init();
      physics.addEnvironment(world.colliders,{id:world.id});
      physics.step(1/60,new ObjectStore());
      for(const [x,z] of [[0,0],[5,3],[-12,4],[7.25,13.75]]){
        const y=world.terrain.heightAt(x,z);
        const hit=physics.raycast([x,y+5,z],[x,y-2,z]);
        expect(hit?.environment).toBe(true);
        expect(hit.point[1]).toBeCloseTo(y,4);
      }
      const start=[-18,world.terrain.heightAt(-18,0),0],end=[18,world.terrain.heightAt(18,0),0];
      const before=await navigation.findPath(start,end);
      expect(before.reachable).toBe(true);
      const camera=new THREE.PerspectiveCamera();
      camera.position.set(400,100,400);camera.updateMatrixWorld();
      world.updateVisualResidency(camera,{complete:true});
      expect(world.visualPartition.status().resident).toBe(0);
      const after=await navigation.findPath(start,end);
      expect(after.reachable).toBe(true);
      expect(after.path).toEqual(before.path);
    } finally {navigation.dispose();physics.dispose();world.dispose();disposeObject3D(world.root);}
  });
  it('drives seeded precipitation and daylight from a single completed simulation tick',()=>{
    const world=createAlienFrontier({chunks:2,scatter:0});
    try {
      const particles=world.root.getObjectByName('WeatherParticles');
      const sun=world.root.children.find(n=>n.isDirectionalLight);
      const state={weather:'snow',daylight:.3,wind:[3,0,-2],precipitation:.5,sunAzimuth:90,sunElevation:30};
      expect(particles.visible).toBe(false);
      world.applyTimelineEnvironment(state,120);
      expect(particles.visible).toBe(true);
      expect(particles.geometry.drawRange.count).toBe(384);
      expect(sun.intensity).toBeCloseTo(.96);
      expect(sun.position.y).toBeCloseTo(16);
      const before=particles.geometry.attributes.position.array.slice();
      world.step(1/60,{tick:121});
      expect(particles.geometry.attributes.position.array).not.toEqual(before);
      world.applyTimelineEnvironment(state,120);
      expect(particles.geometry.attributes.position.array).toEqual(before);
      world.applyTimelineEnvironment({weather:'clear',daylight:1},120);
      expect(particles.visible).toBe(false);
      expect(sun.intensity).toBe(3.2);
      let released=0;
      particles.geometry.addEventListener('dispose',()=>released++);
      world.dispose();world.dispose();
      expect(released).toBe(1);
      expect(world.root.children).toHaveLength(0);
    } finally {world.dispose();}
  });
  it('opens the catalog world and saves/reopens it without adding furniture',async()=>{
    const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Alien frontier',environment:{type:'builtin',id:'alien-frontier'},objects:[]};
    const scene=await openScene({project});
    let restored;
    try{
      expect(scene.snapshot().metadata.environment).toBe('alien-frontier');
      const result=await scene.save();
      expect(result.status).toBe('succeeded');
      expect(result.value.project.environment.id).toBe('alien-frontier');
      expect(result.value.project.objects).toEqual([]);
      restored=await openScenePackage(result.value);
      expect(restored.snapshot().metadata.environment).toBe('alien-frontier');
    } finally {restored?.close();scene.close();}
  });
});
