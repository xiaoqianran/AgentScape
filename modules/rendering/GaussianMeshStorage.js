import {hasVerifiedThreeBridge} from './ThreeCompatibility.js';
import {gaussianRowFields} from './GaussianSpatialIndex.js';

// Narrow compatibility bridge for pinned Three r187 and GSMesh 0.0.3.
// GSMesh does not expose its internal storage attributes/disposal yet.
// Only touch attributes whose typed arrays or compute bindings we own.
export function supportsGaussianStorage(renderer){
  return hasVerifiedThreeBridge('gaussianStorage')&&renderer?.backend?.isWebGPUBackend===true&&
    renderer?._attributes?._tracked instanceof Set&&typeof renderer?._pipelines?.has==='function'&&
    typeof renderer?._nodes?.getForCompute==='function';
}
export function gaussianMeshStorage(mesh,data,renderer){
  if(!supportsGaussianStorage(renderer))return null;
  const arrays=new Set(gaussianRowFields(data).map(([, ,array])=>array));
  const inputs=new Set(),owned=new Set();
  for(const ref of renderer._attributes._tracked){
    const attribute=ref.deref();
    if(attribute&&arrays.has(attribute.array)){inputs.add(attribute);owned.add(attribute);}
  }
  const sorter=mesh.depthSorter;
  const nodes=new Set(sorter?[sorter.keyCompute,sorter.clearBlockSumsCompute,...sorter.radixPasses,
    ...sorter.prefixLevels.flatMap(levels=>levels.flatMap(level=>[level.reduce,level.add]))].filter(Boolean):[]);
  for(const node of nodes){
    if(!renderer._pipelines.has(node))continue;
    for(const group of renderer._nodes.getForCompute(node).bindings){
      for(const binding of group.bindings)if(binding.isStorageBuffer&&binding.attribute)owned.add(binding.attribute);
    }
  }
  return {complete:inputs.size===arrays.size,inputs,owned,nodes,
    bytes:[...owned].reduce((n,a)=>n+(a.array?.byteLength||0),0)};
}
export function releaseGaussianMesh(mesh,data,renderer){
  const storage=gaussianMeshStorage(mesh,data,renderer);
  if(storage){
    for(const node of storage.nodes)node.dispose();
    for(const attribute of storage.owned)attribute.dispose();
  }
}
