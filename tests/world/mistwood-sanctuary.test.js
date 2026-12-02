import * as THREE from 'three';
import {describe,it,expect} from 'vitest';
import {createMistwoodSanctuary,createForestLayout} from '../../modules/world/content/mistwoodSanctuary.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {NavigationSystem} from '../../modules/world/runtime/systems/NavigationSystem.js';
import {RecastNavigationBackend} from '../../modules/navigation/RecastNavigationBackend.js';
import {createRapierPhysicsSystem} from '../helpers/createRapierPhysicsSystem.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {WorldRuntime} from '../../modules/world/runtime/WorldRuntime.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';

describe('Mistwood sanctuary', {timeout:60000},()=>{
  it('has deterministic species and clearings, seam-identical terrain and independent tree geometry',()=>{
    const a=createForestLayout({seed:2718,chunks:4}),b=createForestLayout({seed:2718,chunks:4}),c=createForestLayout({seed:2719,chunks:4});
    expect(a.trees).toEqual(b.trees);expect(a.trees).not.toEqual(c.trees);
    expect(a.plants(a.cells[0])).toEqual(b.plants(b.cells[0]));
    expect(a.trees.every(t=>Math.hypot(t.x,t.z)>7&&t.y===a.terrain.heightAt(t.x,t.z))).toBe(true);
    const world=createMistwoodSanctuary({chunks:4,undergrowth:32});
    try{
      const first=world.root.getObjectByName('ForestTerrain_0:0').geometry,second=world.root.getObjectByName('ForestTerrain_1:0').geometry;
      for(const attr of ['position','normal','color'])for(let z=0;z<=8;z++){
        const a=(z*9+8)*3,b=(z*9)*3;
        expect([...first.attributes[attr].array.slice(a,a+3)]).toEqual([...second.attributes[attr].array.slice(b,b+3)]);
      }
      expect(world.colliders).toHaveLength(world.trees.length+3);
      expect(world.root.getObjectByName('PersistentTreeTrunks').count).toBe(world.trees.length);
      expect(world.lods).toHaveLength(0);
      expect(world.ecosystem.plantCandidates).toBe(16*32);
    }finally{world.dispose();}
  });
  it('streams deterministic foliage with exact instance budgets and releases each resident/persistent batch once',()=>{
    const world=createMistwoodSanctuary({chunks:4,undergrowth:80,partitionOptions:{maxChunks:1,maxBytes:80*304,maxStarts:1}});
    const camera=new THREE.PerspectiveCamera();const tree=world.root.getObjectByName('PersistentTreeTrunks');
    let treeDisposed=0;tree.addEventListener('dispose',()=>treeDisposed++);
    try{
      const update=(x,z)=>{camera.position.set(x,3,z);camera.updateMatrixWorld();return world.updateVisualResidency(camera,{complete:true});};
      const first=update(-18,-18);expect(first).toMatchObject({resident:1,ready:true});
      const lod=world.lods[0],matrices=lod.levels[1].object.children[0].instanceMatrix.array.slice();
      let releases=0;lod.levels[1].object.children[0].addEventListener('dispose',()=>releases++);
      expect(first.reservedBytes).toBeLessThanOrEqual(80*304);
      const count=world.colliders.length;
      update(500,500);expect(world.lods).toHaveLength(0);expect(releases).toBe(1);
      expect(tree.parent).not.toBeNull();expect(world.colliders).toHaveLength(count);
      update(-18,-18);expect(world.lods[0].levels[1].object.children[0].instanceMatrix.array).toEqual(matrices);
      world.dispose();world.dispose();expect(treeDisposed).toBe(1);
      expect(world.visualPartition.status()).toMatchObject({closed:true,resident:0,reservedBytes:0});
    }finally{world.dispose();}
  });
  it('validates default-scale Rapier tree colliders and a Recast route independent of foliage residency',async()=>{
    const world=createMistwoodSanctuary(),physics=createRapierPhysicsSystem();
    const navigation=new NavigationSystem({store:new ObjectStore(),physics,nativeEnvironmentColliders:world.navigationColliders,backend:new RecastNavigationBackend()});
    try{
      await physics.init();physics.addEnvironment(world.colliders,{id:world.id});
      physics.step(1/60,new ObjectStore());
      expect(world.ecosystem).toMatchObject({span:144,cells:144,treeCount:1201,plantCandidates:103680});
      const tree=world.trees[0],hit=physics.raycast([tree.x,tree.y+tree.height+1,tree.z],[tree.x,tree.y-.2,tree.z]);
      expect(hit?.environment).toBe(true);expect(hit.point[1]).toBeGreaterThan(tree.y+tree.height*.6);
      const start=[0,world.terrain.heightAt(0,0),0],end=[0,world.terrain.heightAt(0,-60),-60];
      const before=await navigation.findPath(start,end);
      expect(before.reachable).toBe(true);expect(before.cost).toBeGreaterThanOrEqual(59);
      const build=navigation.status().lastBuild;
      const camera=new THREE.PerspectiveCamera();camera.position.set(0,4,0);
      world.updateVisualResidency(camera,{complete:true});expect(world.visualPartition.status().resident).toBeGreaterThan(0);
      camera.position.set(1000,10,1000);world.updateVisualResidency(camera,{complete:true});
      expect(world.visualPartition.status().resident).toBe(0);
      const after=await navigation.findPath(start,end);
      expect(after.path).toEqual(before.path);expect(navigation.status().lastBuild).toEqual(build);
    }finally{navigation.dispose();physics.dispose();world.dispose();}
  });
  it('persists the curated forest identity without serializing camera-resident foliage or furniture',async()=>{
    const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Mistwood',environment:{type:'builtin',id:'mistwood-sanctuary'},objects:[]};
    const scene=await openScene({project});
    let restored;
    try{
      const result=await scene.save();
      expect(result.status).toBe('succeeded');expect(result.value.project.environment.id).toBe('mistwood-sanctuary');
      expect(result.value.project.objects).toEqual([]);
      restored=await openScenePackage(result.value);
      expect(restored.snapshot().metadata.environment).toBe('mistwood-sanctuary');
    }finally{restored?.close();scene.close();}
  });
  it('exposes a real bidirectional portal pair in the default forest with physics and navigation verification',async()=>{
    const world=new WorldRuntime({assetModule:createAssetModule({manifestStore:null,libraryStore:null}),
      environmentFactory:()=>createMistwoodSanctuary({undergrowth:0})});
    await world.init();
    try{
      const portals=world.queries.listPortals();
      expect(portals).toHaveLength(2);
      const north=portals.find(p=>p.id==='mistwood:north-to-clearing');
      const south=portals.find(p=>p.id==='mistwood:clearing-to-north');
      expect(north.exit).toEqual(south.entry);expect(south.exit).toEqual(north.entry);
      expect(world.environment.root.getObjectByName('MistwoodNorthPortal')).toBeTruthy();
      expect(world.environment.root.getObjectByName('MistwoodClearingPortal')).toBeTruthy();
      await world.spawn('agent',{id:'explorer',position:[south.entry[0],south.entry[1]+.05,south.entry[2]]});
      world.stepSimulation(1/60);
      expect(await world.commands.traversePortal('explorer',south.id)).toMatchObject({status:'portal-traversed',walked:false});
      const position=world.physics.getPosition('explorer');
      expect(Math.hypot(position[0]-south.exit[0],position[2]-south.exit[2])).toBeLessThan(.4);
      expect(await world.commands.traversePortal('explorer',north.id)).toMatchObject({status:'portal-traversed',walked:false});
      world.stepSimulation(1/60);
      expect(Math.hypot(world.physics.getPosition('explorer')[0],world.physics.getPosition('explorer')[2])).toBeLessThan(.4);
    }finally{world.dispose();}
  },60000);

});

it('keeps native GPU instance admission by default and explicitly enables real shadow casters for volumetric lighting',()=>{
 const ordinary=createMistwoodSanctuary({chunks:4,undergrowth:0});
 const lit=createMistwoodSanctuary({chunks:4,undergrowth:0,volumetricLighting:true});
 try{
  expect(ordinary.rendering.lightShafts).toBeUndefined();
  expect(ordinary.gpuDrivenBatches.every(mesh=>!mesh.castShadow)).toBe(true);
  const shafts=lit.rendering.lightShafts;
  expect(shafts.light.castShadow).toBe(true);expect(shafts.light.shadow.mapSize.toArray()).toEqual([2048,2048]);
  expect(lit.gpuDrivenBatches.every(mesh=>mesh.castShadow)).toBe(true);
  const initial=shafts.density;lit.applyTimelineEnvironment({weather:'fog',daylight:1},60);
  expect(shafts.density).toBeGreaterThan(initial);
  expect(lit.colliders).toEqual(ordinary.colliders);
 }finally{ordinary.dispose();lit.dispose();}
});
