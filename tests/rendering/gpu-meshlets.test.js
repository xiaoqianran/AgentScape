import * as THREE from 'three';
import {describe,it,expect,vi} from 'vitest';
import {buildMeshlets,GpuMeshlets} from '../../modules/rendering/GpuMeshlets.js';
import {compactMeshletIndicesReference,GpuMeshletIndexCompaction} from '../../modules/rendering/GpuMeshletIndexCompaction.js';
import {buildDepthPyramid,depthPyramidLayout,isDepthRectOccluded,safeOpaqueMesh,depthStateMatches} from '../../modules/rendering/HiZOcclusion.js';

const renderer=()=>({coordinateSystem:THREE.WebGPUCoordinateSystem,compute:vi.fn(),backend:{isWebGPUBackend:true,device:{limits:{
  maxStorageBufferBindingSize:128*1024*1024,maxBufferSize:256*1024*1024,maxComputeWorkgroupsPerDimension:65535,
  maxComputeInvocationsPerWorkgroup:256,maxComputeWorkgroupSizeX:256,maxStorageBuffersPerShaderStage:8
}}}});
function fixture(){
  const scene=new THREE.Scene(),geometry=new THREE.SphereGeometry(1,32,32),material=new THREE.MeshBasicMaterial();
  const source=new THREE.Mesh(geometry,material),camera=new THREE.PerspectiveCamera(60,1,.1,100);
  scene.add(source);source.position.z=-5;camera.updateMatrixWorld();
  return {scene,geometry,material,source,camera,dispose(){geometry.dispose();material.dispose();}};
}
describe('conservative Hi-Z reference',()=>{
  it('uses max reduction and keeps uncovered depth at odd boundaries',()=>{
    const p=buildDepthPyramid(new Float32Array([.1,.2,.3,.4,.5,.6]),3,2);
    expect(p.levels.map(({width,height,scale})=>[width,height,scale])).toEqual([[2,1,2],[1,1,4]]);
    expect(p.data[0]).toBeCloseTo(.5);expect(p.data[1]).toBe(1);expect(p.data[2]).toBe(1);
    expect(depthPyramidLayout(1920,1080).count).toBeLessThan(1920*1080/2);
  });
  it('retains partial coverage, equal depth and viewport edges',()=>{
    const depth=new Float32Array(64*64).fill(.2),rect=[20,20,23,23];
    expect(isDepthRectOccluded(buildDepthPyramid(depth,64,64),rect,.5)).toBe(true);
    expect(isDepthRectOccluded(buildDepthPyramid(depth,64,64),rect,.2)).toBe(false);
    expect(isDepthRectOccluded(buildDepthPyramid(depth,64,64),[0,0,4,4],.9)).toBe(false);
    depth[21*64+21]=1;
    expect(isDepthRectOccluded(buildDepthPyramid(depth,64,64),rect,.5)).toBe(false);
    expect(isDepthRectOccluded(buildDepthPyramid(depth,64,64),rect,NaN)).toBe(false);
  });
  it('never culls any rectangle with an uncovered source texel (deterministic random)',()=>{
    let seed=741;const rand=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/2**32;
    for(let i=0;i<100;i++){
      const width=47,height=39,depth=new Float32Array(width*height).fill(.15);
      const x=3+Math.floor(rand()*29),y=3+Math.floor(rand()*21),w=1+Math.floor(rand()*10),h=1+Math.floor(rand()*10);
      depth[(y+Math.floor(rand()*(h+1)))*width+x+Math.floor(rand()*(w+1))]=1;
      expect(isDepthRectOccluded(buildDepthPyramid(depth,width,height),[x,y,x+w,y+h],.9)).toBe(false);
    }
  });
});
describe('indexed GPU meshlets',()=>{
  it('preserves exact contiguous index order and bounds every vertex within each cluster',()=>{
    const f=fixture();try{
      const {clusters,bounds}=buildMeshlets(f.geometry);let offset=0;
      for(const [i,c] of clusters.entries()){
        expect(c.firstIndex).toBe(offset);expect(c.indexCount/3).toBeLessThanOrEqual(124);expect(c.vertexCount).toBeLessThanOrEqual(64);
        for(let j=offset;j<offset+c.indexCount;j++){
          const v=f.geometry.index.getX(j),p=f.geometry.attributes.position;
          for(let k=0;k<3;k++)expect(Math.abs(p.array[v*3+k]-bounds[i*8+k])).toBeLessThanOrEqual(bounds[i*8+4+k]);
        }
        offset+=c.indexCount;
      }
      expect(offset).toBe(f.geometry.index.count);
    }finally{f.dispose();}
  });
  it('rejects invalid indices and nonfinite positions',()=>{
    const f=fixture();try{
      f.geometry.index.setX(0,65535);expect(()=>buildMeshlets(f.geometry)).toThrow('MESHLET_INVALID_INDEX');
      f.geometry.index.setX(0,0);f.geometry.attributes.position.setX(0,NaN);expect(()=>buildMeshlets(f.geometry)).toThrow('MESHLET_INVALID_POSITION');
    }finally{f.dispose();}
  });
  it('sets indirect offsets, restores source geometry after errors, and keeps source ownership',()=>{
    const f=fixture(),r=renderer(),adapter=new GpuMeshlets(r,[f.source]),batch=adapter.batches[0];
    const sourceDispose=vi.spyOn(f.geometry,'dispose');
    try{
      expect(batch.clusters.length).toBeGreaterThan(1);
      expect(batch.geometry.indirectOffset).toEqual(batch.clusters.map((_,i)=>i*20));
      expect([...batch.indirect.array]).toEqual(batch.clusters.flatMap(c=>[c.indexCount,1,c.firstIndex,0,0]));
      expect(()=>adapter.render(f.camera,()=>{expect(f.source.geometry).toBe(batch.geometry);throw Error('draw');})).toThrow('draw');
      expect(f.source.geometry).toBe(f.geometry);expect(r.compute).toHaveBeenCalledOnce();
      f.geometry.attributes.position.needsUpdate=true;
      adapter.render(f.camera,()=>expect(f.source.geometry).toBe(f.geometry));
      expect(r.compute).toHaveBeenCalledOnce();
    }finally{adapter.dispose();adapter.dispose();expect(sourceDispose).not.toHaveBeenCalled();f.dispose();}
  });
  it('restores native geometry when compute throws, rejects unsafe sources',()=>{
    const f=fixture(),r=renderer(),onError=vi.fn(),adapter=new GpuMeshlets(r,[f.source],[],onError);
    try{
      r.compute.mockImplementation(()=>{throw Error('compute');});
      adapter.render(f.camera,()=>expect(f.source.geometry).toBe(f.geometry));
      expect(onError).toHaveBeenCalledOnce();expect(adapter.diagnostics().batches).toBe(0);
      f.material.alphaTest=.2;expect(safeOpaqueMesh(f.source)).toBe(false);
      f.material.alphaTest=0;f.source.castShadow=true;expect(new GpuMeshlets(r,[f.source]).batches).toHaveLength(0);
    }finally{adapter.dispose();f.dispose();}
  });
});

describe('GPU index compaction admission and ownership',()=>{
  it('compacts nonadjacent variable-length clusters in original order, including empty and all-visible cuts',()=>{
    const indices=new Uint16Array([2,0,1,4,3,2,8,5,6,6,5,7]);
    const clusters=[{firstIndex:0,indexCount:3},{firstIndex:3,indexCount:6},{firstIndex:9,indexCount:3}];
    expect([...compactMeshletIndicesReference(indices,clusters,[1,0,1])]).toEqual([2,0,1,6,5,7]);
    expect([...compactMeshletIndicesReference(indices,clusters,[0,0,0])]).toEqual([]);
    expect([...compactMeshletIndicesReference(indices,clusters,[1,1,1])]).toEqual([...indices]);
  });
  it('uses one indexed indirect draw, caches stable frusta and preserves native geometry',()=>{
    vi.stubGlobal('GPUBufferUsage',{INDEX:16,STORAGE:128});
    const f=fixture(),r=renderer();r._attributes={update:vi.fn()};r.backend.get=()=>({buffer:{usage:144}});
    const adapter=new GpuMeshlets(r,[f.source],[],()=>{},{compactIndices:true}),batch=adapter.batches[0];
    try{
      expect(batch.compaction).toBeInstanceOf(GpuMeshletIndexCompaction);
      expect(batch.geometry.index).toBe(batch.compaction.output);
      expect(batch.geometry.indirectOffset).toBe(0);
      expect(r._attributes.update).toHaveBeenCalledWith(batch.compaction.output,2);
      expect(batch.compaction.output.array).toBeInstanceOf(Uint32Array);
      expect([...batch.compaction.input.array]).toEqual([...f.geometry.index.array]);
      adapter.render(f.camera,()=>expect(f.source.geometry).toBe(batch.geometry));
      expect(r.compute.mock.calls[0][0]).toHaveLength(4);
      adapter.render(f.camera,()=>{});
      expect(r.compute).toHaveBeenCalledOnce();
      f.camera.position.x=.25;adapter.render(f.camera,()=>{});
      expect(r.compute).toHaveBeenCalledTimes(2);
      expect(f.source.geometry).toBe(f.geometry);
      expect(adapter.diagnostics()).toMatchObject({compactedBatches:1,indirectCommands:1,dispatches:2});
    }finally{adapter.dispose();f.dispose();vi.unstubAllGlobals();}
  });
  it('retains multi-indirect drawing if index usage is unsupported or automatic admission rejects a small batch',()=>{
    vi.stubGlobal('GPUBufferUsage',{INDEX:16,STORAGE:128});
    const f=fixture(),r=renderer();r._attributes={update:vi.fn()};r.backend.get=()=>({buffer:{usage:128}});
    const adapter=new GpuMeshlets(r,[f.source],[],()=>{},{compactIndices:true});
    const automatic=new GpuMeshlets(r,[f.source]);
    try{
      expect(adapter.batches[0].compaction).toBeNull();
      expect(adapter.diagnostics().compactionFallbacks).toEqual(['MESHLET_INDEX_STORAGE_UNAVAILABLE']);
      expect(adapter.batches[0].geometry.indirectOffset).toBeInstanceOf(Array);
      expect(automatic.diagnostics().compactedBatches).toBe(0);
    }finally{adapter.dispose();automatic.dispose();f.dispose();vi.unstubAllGlobals();}
  });
  it('compares exact depth-producing state rather than assuming the previous frame is valid',()=>{
    const g={},attribute={};
    const state=[g,attribute,0,1,2,3,1920,1080];
    expect(depthStateMatches(state,[...state])).toBe(true);
    for(const next of [[{},...state.slice(1)],[g,attribute,1,...state.slice(3)],state.slice(1),[...state.slice(0,-1),1079]])
      expect(depthStateMatches(state,next)).toBe(false);
    expect(depthStateMatches(null,state)).toBe(false);
  });
});

it('admits visible static meshlets incrementally and evicts distant batches without changing source geometry',()=>{
  const f=fixture(),r=renderer(),b=new THREE.Mesh(f.geometry.clone(),f.material),c=new THREE.Mesh(f.geometry.clone(),f.material);
  b.position.set(1,0,-5);c.position.set(100,0,-5);f.scene.add(b,c);
  const sources=[f.source,b,c],originals=sources.map(m=>m.geometry),adapter=new GpuMeshlets(r);
  try{
    let d=adapter.updateResidency(f.camera,sources,{maxAdmissions:1,maxBatches:2});
    expect(d.batches).toBe(1);expect(d.residency.lastAdmissions).toBe(1);
    d=adapter.updateResidency(f.camera,sources,{maxAdmissions:1,maxBatches:2});
    expect(d.batches).toBe(2);expect(d.residency.visible).toBe(2);
    f.camera.position.x=100;f.camera.lookAt(100,0,-5);f.camera.updateMatrixWorld(true);
    d=adapter.updateResidency(f.camera,sources,{maxAdmissions:1,maxBatches:2});
    expect(d.batches).toBe(1);expect(d.residency.evictions).toBe(2);
    expect(adapter.batches[0].source).toBe(c);
    expect(sources.map(m=>m.geometry)).toEqual(originals);
  }finally{adapter.dispose();b.geometry.dispose();c.geometry.dispose();f.dispose();}
});
