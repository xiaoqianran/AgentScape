import * as THREE from 'three';
import { describe,expect,it,vi } from 'vitest';
import { buildStaticInstanceBounds,canGpuCullStaticInstances,GpuStaticInstances,visibleStaticInstanceIndices } from '../../modules/rendering/GpuStaticInstances.js';
import { createMistwoodSanctuary } from '../../modules/world/content/mistwoodSanctuary.js';

const fakeRenderer=()=>({coordinateSystem:THREE.WebGPUCoordinateSystem,compute:vi.fn(),backend:{isWebGPUBackend:true,device:{limits:{
  maxStorageBufferBindingSize:128*1024*1024,maxBufferSize:256*1024*1024,maxComputeWorkgroupsPerDimension:65535,
  maxComputeInvocationsPerWorkgroup:256,maxComputeWorkgroupSizeX:256,maxStorageBuffersPerShaderStage:8
}}}});
function fixture({count=256,indexed=true,colors=true}={}){
  const scene=new THREE.Scene(),geometry=indexed?new THREE.BoxGeometry(2,2,2):new THREE.BoxGeometry(2,2,2).toNonIndexed();
  const material=new THREE.MeshStandardMaterial({color:0xabcdef});
  const mesh=new THREE.InstancedMesh(geometry,material,count),m=new THREE.Matrix4();
  for(let i=0;i<count;i++){
    m.makeTranslation(i<2?i*3:100+i,0,-5);
    mesh.setMatrixAt(i,m);
    if(colors)mesh.setColorAt(i,new THREE.Color(i/count,.4,.6));
  }
  mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
  scene.add(mesh);
  const camera=new THREE.PerspectiveCamera(60,1,.1,100);camera.updateMatrixWorld();
  return {scene,mesh,geometry,material,camera,dispose(){mesh.dispose();geometry.dispose();material.dispose();}};
}

describe('production GPU static instances',()=>{
  it('uses conservative bounds, including nonuniform transforms and tangent boxes',()=>{
    const f=fixture({count:3});
    try{
      const m=new THREE.Matrix4().makeScale(2,3,4);m.setPosition(5,0,0);f.mesh.setMatrixAt(0,m);
      const bounds=buildStaticInstanceBounds(f.mesh);
      expect([...bounds.subarray(0,3)]).toEqual([5,0,0]);
      expect(bounds[4]).toBeGreaterThanOrEqual(2);expect(bounds[5]).toBeGreaterThanOrEqual(3);expect(bounds[6]).toBeGreaterThanOrEqual(4);
      const frustum=new THREE.Frustum(new THREE.Plane(new THREE.Vector3(-1,0,0),3),
        ...Array.from({length:5},()=>new THREE.Plane(new THREE.Vector3(0,1,0),1000)));
      expect(visibleStaticInstanceIndices(bounds,frustum)).toContain(0);
      expect(visibleStaticInstanceIndices(bounds,frustum)).not.toContain(2);
    }finally{f.dispose();}
  });
  it.each([true,false])('uses the correct indirect layout for indexed=%s and preserves the original material',indexed=>{
    const f=fixture({indexed}),r=fakeRenderer(),adapter=new GpuStaticInstances(r,[f.mesh]);
    try{
      expect(adapter.batches).toHaveLength(1);
      const batch=adapter.batches[0];
      expect([...batch.indirect.array]).toEqual(indexed?[f.geometry.index.count,0,0,0,0]:[f.geometry.attributes.position.count,0,0,0]);
      adapter.render(f.camera,()=>{
        expect(f.mesh.visible).toBe(false);expect(batch.proxy.parent).toBe(f.scene);expect(batch.proxy.material).toBe(f.material);
        expect(batch.proxy.geometry).not.toBe(f.geometry);expect(f.mesh.geometry.indirect).toBeNull();
      });
      expect(f.mesh.visible).toBe(true);expect(batch.proxy.parent).toBeNull();
      expect(r.compute).toHaveBeenCalledOnce();
      adapter.render(f.camera,()=>{});expect(r.compute).toHaveBeenCalledOnce();
      f.camera.position.x=2;adapter.render(f.camera,()=>{});expect(r.compute).toHaveBeenCalledTimes(2);
      expect(adapter.diagnostics()).toMatchObject({batches:1,sourceInstances:256,computePasses:2,failures:0});
    }finally{adapter.dispose();f.dispose();}
  });
  it('combines dirty batches into one compute pass and restores originals on draw failure',()=>{
    const a=fixture(),b=fixture(),r=fakeRenderer();
    a.scene.add(b.mesh);
    const adapter=new GpuStaticInstances(r,[a.mesh,b.mesh]);
    try{
      expect(()=>adapter.render(a.camera,()=>{throw Error('draw failed');})).toThrow('draw failed');
      expect(r.compute).toHaveBeenCalledOnce();expect(r.compute.mock.calls[0][0]).toHaveLength(4);
      expect(a.mesh.visible&&b.mesh.visible).toBe(true);expect(a.scene.children).toEqual([a.mesh,b.mesh]);
    }finally{adapter.dispose();a.dispose();b.dispose();}
  });
  it('draws native batches when compute fails, without consuming a stale indirect command',()=>{
    const f=fixture(),r=fakeRenderer(),onError=vi.fn(),adapter=new GpuStaticInstances(r,[f.mesh],onError);
    r.compute.mockImplementation(()=>{throw Error('compute failed');});
    try{
      adapter.render(f.camera,()=>{expect(f.mesh.visible).toBe(true);expect(f.scene.children).toEqual([f.mesh]);});
      expect(onError).toHaveBeenCalledOnce();expect(adapter.diagnostics()).toMatchObject({batches:0,failures:1});
    }finally{adapter.dispose();f.dispose();}
  });
  it('keeps original instances when data changes, or visibility/material requires the native path',()=>{
    const f=fixture(),r=fakeRenderer(),adapter=new GpuStaticInstances(r,[f.mesh]);
    try{
      adapter.render(f.camera,()=>{});
      f.mesh.instanceMatrix.needsUpdate=true;
      adapter.render(f.camera,()=>expect(f.mesh.visible).toBe(true));
      expect(r.compute).toHaveBeenCalledOnce();
      f.mesh.castShadow=true;expect(canGpuCullStaticInstances(f.mesh,r)).toBe(false);f.mesh.castShadow=false;
      f.material.transparent=true;expect(canGpuCullStaticInstances(f.mesh,r)).toBe(false);f.material.transparent=false;
      f.mesh.frustumCulled=false;expect(canGpuCullStaticInstances(f.mesh,r)).toBe(false);f.mesh.frustumCulled=true;
      expect(canGpuCullStaticInstances(f.mesh,{backend:{isWebGLBackend:true}})).toBe(false);
    }finally{adapter.dispose();f.dispose();}
  });
  it('releases owned resources exactly once and does not dispose the original asset',()=>{
    const f=fixture(),r=fakeRenderer(),adapter=new GpuStaticInstances(r,[f.mesh]),batch=adapter.batches[0];
    const proxy=vi.spyOn(batch.proxy,'dispose'),indirect=vi.spyOn(batch.indirect,'dispose'),source=vi.spyOn(f.mesh,'dispose'),mat=vi.spyOn(f.material,'dispose');
    adapter.dispose();adapter.dispose();
    expect(proxy).toHaveBeenCalledOnce();expect(indirect).toHaveBeenCalledOnce();
    expect(source).not.toHaveBeenCalled();expect(mat).not.toHaveBeenCalled();
    f.dispose();
  });
  it('opts the three persistent Mistwood tree batches into GPU culling, not streamed foliage',()=>{
    const world=createMistwoodSanctuary({undergrowth:0});
    try{
      expect(world.gpuDrivenBatches.map(x=>x.name)).toEqual(['PersistentTreeTrunks','ConiferCanopies','BroadleafCanopies']);
      expect(world.gpuDrivenBatches.every(x=>canGpuCullStaticInstances(x,fakeRenderer()))).toBe(true);
      expect(world.gpuDrivenBatches.reduce((n,x)=>n+x.count,0)).toBe(world.ecosystem.persistentInstances);
    }finally{world.dispose();}
  });
});

describe('shared depth visibility for static instance batches',()=>{
  it('invalidates cached compaction on depth revisions, removal and unsupported materials',()=>{
    const f=fixture(),r=fakeRenderer(),adapter=new GpuStaticInstances(r,[f.mesh]);
    const buffer={},hiz={buffer,revision:1,occluded:()=>null};
    // makeCompact constructs a lazy TSL node; hardware acceptance exercises
    // the actual occlusion expression. The mock observes dispatch decisions.
    try{
      adapter.render(f.camera,()=>{},{hiz});
      const batch=adapter.batches[0];
      expect(batch.hizCompact).toBeTruthy();
      expect(r.compute.mock.calls[0][0][1]).toBe(batch.hizCompact);
      adapter.render(f.camera,()=>{},{hiz});
      expect(r.compute).toHaveBeenCalledOnce();
      hiz.revision=2;adapter.render(f.camera,()=>{},{hiz});
      expect(r.compute).toHaveBeenCalledTimes(2);
      f.material.depthTest=false;adapter.render(f.camera,()=>{},{hiz});
      expect(batch.hizCompact).toBeNull();
      expect(r.compute.mock.calls[2][0][1]).toBe(batch.compact);
      f.material.depthTest=true;adapter.render(f.camera,()=>{},{hiz});
      expect(batch.hizCompact).toBeTruthy();
      adapter.render(f.camera,()=>{});
      expect(batch.hizCompact).toBeNull();
      expect(r.compute).toHaveBeenCalledTimes(5);
    }finally{adapter.dispose();f.dispose();}
  });
});

describe('invalid GPU static bounds',()=>{
  it('never admits Float32-overflowing bounds that would create invalid GPU visibility arithmetic',()=>{
    const f=fixture({count:256}),r=fakeRenderer(),m=new THREE.Matrix4();
    f.geometry.scale(10,10,10);f.geometry.computeBoundingBox();
    m.makeScale(1e38,1e38,1e38);f.mesh.setMatrixAt(0,m);
    f.mesh.instanceMatrix.needsUpdate=true;
    const report=vi.fn(),adapter=new GpuStaticInstances(r,[f.mesh],report);
    try{
      expect(adapter.batches).toHaveLength(0);
      expect(report).toHaveBeenCalledOnce();
      adapter.render(f.camera,()=>expect(f.mesh.visible).toBe(true));
      expect(r.compute).not.toHaveBeenCalled();
    }finally{adapter.dispose();f.dispose();}
  });
});
