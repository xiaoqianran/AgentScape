import * as THREE from 'three';
import {describe,expect,it} from 'vitest';
import {RecastNavigationBackend} from '../../modules/navigation/RecastNavigationBackend.js';
import {NavigationSystem} from '../../modules/world/runtime/systems/NavigationSystem.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';

const settings={agentRadius:.3,agentHeight:1.7,maxClimb:.3,maxSlope:45};
function floor(){
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(48,48,32,32),new THREE.MeshBasicMaterial());
  mesh.rotation.x=-Math.PI/2;mesh.updateMatrixWorld(true);return mesh;
}
function barrier(){
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(.8,2,8),new THREE.MeshBasicMaterial());
  mesh.position.set(0,1,0);mesh.updateMatrixWorld(true);return mesh;
}
function input(mesh){
  mesh.updateMatrixWorld(true);
  const positions=new Float32Array(mesh.geometry.attributes.position.count*3),vertex=new THREE.Vector3();
  for(let i=0;i<mesh.geometry.attributes.position.count;i++)
    vertex.fromBufferAttribute(mesh.geometry.attributes.position,i).applyMatrix4(mesh.matrixWorld).toArray(positions,i*3);
  return {positions,indices:Uint32Array.from(mesh.geometry.index.array)};
}
const route=(backend,start=[-15,0,0],end=[15,0,0])=>backend.queryPath(start,end,{halfExtents:[.75,1.7,.75]});
const distance=path=>path.slice(1).reduce((n,v,i)=>n+Math.hypot(v.x-path[i].x,v.y-path[i].y,v.z-path[i].z),0);
function dispose(...meshes){for(const m of meshes){m.geometry.dispose();m.material.dispose();}}

describe('Incremental static Recast layers',()=>{
  it('keeps the established generator for small indoor worlds by default',async()=>{
    const small=new THREE.Mesh(new THREE.PlaneGeometry(14,10),new THREE.MeshBasicMaterial());
    small.rotation.x=-Math.PI/2;
    const backend=new RecastNavigationBackend();
    try{
      const built=await backend.build([input(small)],settings);
      expect(built).toMatchObject({success:true,metrics:{mode:'legacy-full'}});
      expect(backend.staticPlan).toBeNull();
      expect(route(backend,[-4,0,0],[4,0,0]).computed.success).toBe(true);
    }finally{backend.dispose();dispose(small);}
  });

  it('rasterizes only padded dirty tiles on move/delete, preserves seams and matches a fresh build',async()=>{
    const ground=floor(),wall=barrier(),backend=new RecastNavigationBackend(),fresh=new RecastNavigationBackend();
    try{
      const first=await backend.build([input(ground),input(wall)],settings);
      expect(first.success).toBe(true);expect(first.metrics).toMatchObject({mode:'full-tiled',reusedTiles:0});
      expect(first.metrics.totalTiles).toBeGreaterThanOrEqual(100);
      const detour=route(backend);
      expect(detour.computed.success).toBe(true);
      expect(distance(detour.computed.path)).toBeGreaterThan(30.5);
      const previous=backend.staticPlan,priorQuery=backend.query;
      wall.position.z=12;
      const next=await backend.build([input(ground),input(wall)],settings);
      expect(next.success).toBe(true);
      expect(next.metrics.mode).toBe('incremental');
      expect(next.metrics.rasterizedTiles).toBeGreaterThan(0);
      expect(next.metrics.rasterizedTiles).toBeLessThan(next.metrics.totalTiles/3);
      expect(next.metrics.rasterizedTiles+next.metrics.reusedTiles).toBe(next.metrics.totalTiles);
      expect(backend.query).not.toBe(priorQuery);
      for(let i=0;i<previous.layers.length;i++){
        if(!backend.staticPlan.dirty.includes(i))expect(backend.staticPlan.layers[i]).toBe(previous.layers[i]);
      }
      const direct=route(backend);
      expect(distance(direct.computed.path)).toBeCloseTo(30,1);
      expect((await fresh.build([input(ground),input(wall)],settings)).success).toBe(true);
      const independent=route(fresh);
      expect(direct).toEqual(independent);
      const movedQuery=backend.query;
      const unchanged=await backend.build([input(ground),input(wall)],settings);
      expect(unchanged.metrics).toMatchObject({mode:'unchanged',rasterizedTiles:0,reusedTiles:next.metrics.totalTiles});
      expect(backend.query).toBe(movedQuery);
      const removed=await backend.build([input(ground)],settings);
      expect(removed.success).toBe(true);expect(removed.metrics.mode).toBe('incremental');
      expect(removed.metrics.rasterizedTiles).toBeGreaterThan(0);
      expect(distance(route(backend).computed.path)).toBeCloseTo(30,1);
    }finally{backend.dispose();fresh.dispose();dispose(ground,wall);}
  },20000);

  it('cancels a staged raster/assembly without replacing the committed cache',async()=>{
    const ground=floor(),wall=barrier(),backend=new RecastNavigationBackend();
    try{
      const geometry=[input(ground),input(wall)];
      expect((await backend.build(geometry,settings)).success).toBe(true);
      const query=backend.query,plan=backend.staticPlan,before=route(backend);
      wall.position.z=10;
      let checks=0;
      const canceled=await backend.build([input(ground),input(wall)],settings,{isCurrent:()=>++checks<20});
      expect(canceled).toMatchObject({success:false,code:'NAVMESH_CHANGED_DURING_BUILD'});
      expect(backend.query).toBe(query);expect(backend.staticPlan).toBe(plan);expect(route(backend)).toEqual(before);
      const retry=await backend.build([input(ground),input(wall)],settings);
      expect(retry.success).toBe(true);expect(retry.metrics.mode).toBe('incremental');
      const pending=backend.build([input(ground),input(wall)],{...settings,agentRadius:.45});
      await new Promise(resolve=>setImmediate(resolve));
      backend.dispose();
      expect(await pending).toMatchObject({success:false,code:'NAVMESH_CHANGED_DURING_BUILD'});
      expect(backend.isReady()).toBe(false);expect(backend.staticPlan).toBeNull();
    }finally{backend.dispose();dispose(ground,wall);}
  },20000);

  it('replays dynamic obstacles after static publication and never serves a stale world route',async()=>{
    const ground=floor(),wall=barrier(),store=new ObjectStore(),backend=new RecastNavigationBackend();
    const obstacles=[{id:'dynamic-box',shape:'box',sourceShape:'box',quality:'exact',position:[-6,.8,0],halfExtents:[.8,.8,2],angle:0}];
    const physics={getNavigationObstacles:()=>({items:obstacles,skipped:[]})};
    const record={id:'wall',object:wall,manifest:{physics:{body:'fixed'}},state:{}};
    store.add('wall',record);
    const navigation=new NavigationSystem({store,physics,environmentRoots:[ground],backend});
    try{
      const before=await navigation.findPath([-15,0,0],[15,0,0]);
      expect(before.reachable).toBe(true);expect(navigation.isRouteCurrent(before)).toBe(true);
      expect(backend.obstacles.size).toBe(1);
      const query=backend.query;
      wall.position.z=12;navigation.invalidateIfStatic(record,'test-move');
      expect(navigation.isRouteCurrent(before)).toBe(false);
      const pending=navigation.findPath([-15,0,0],[15,0,0]);
      await new Promise(resolve=>setImmediate(resolve));
      navigation.invalidate('changed-again');
      const stale=await pending;
      expect(stale).toMatchObject({reachable:false,reason:'NAVMESH_CHANGED_DURING_BUILD',path:[]});
      expect(backend.query).toBe(query);expect(navigation.status().dirty).toBe(true);
      const after=await navigation.findPath([-15,0,0],[15,0,0]);
      expect(after.reachable).toBe(true);expect(after.buildVersion).toBe(before.buildVersion+1);
      expect(navigation.isRouteCurrent(after)).toBe(true);expect(navigation.isRouteCurrent(before)).toBe(false);
      expect(backend.obstacles.has('dynamic-box')).toBe(true);
      expect(navigation.status().lastBuild.metrics.mode).toBe('incremental');
      expect(after.cost).toBeGreaterThan(30);
    }finally{navigation.dispose();dispose(ground,wall);}
  },20000);

  it('keeps independent worlds and rebuilds when the agent config changes',async()=>{
    const ground=floor(),a=new RecastNavigationBackend(),b=new RecastNavigationBackend();
    try{
      const inputs=[input(ground)];
      expect((await a.build(inputs,settings)).success).toBe(true);
      expect((await b.build(inputs,settings)).success).toBe(true);
      const old=b.query;
      const result=await a.build(inputs,{...settings,agentRadius:.6});
      expect(result.metrics).toMatchObject({mode:'full-tiled',reusedTiles:0});
      expect(b.query).toBe(old);
      a.dispose();expect(route(b).computed.success).toBe(true);
    }finally{a.dispose();b.dispose();dispose(ground);}
  },20000);
});
