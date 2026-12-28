import * as THREE from 'three/webgpu';
import {hasVerifiedThreeBridge} from './ThreeCompatibility.js';
import { Fn, If, Loop, instanceIndex, localId, storage, uint, workgroupId } from 'three/tsl';
import { AttributeType } from 'three/src/renderers/common/Constants.js';

const BLOCK=64,MIN_CLUSTERS=16;

// Three r187 creates an INDEX|STORAGE buffer only when the attribute is
// initialized through the index path first. Encapsulate the version-pinned
// bridge here, and keep the multi-indirect path on unsupported backends.
export function canCompactMeshletIndices(renderer,indexCount,clusterCount){
  const limits=renderer?.backend?.device?.limits,usage=globalThis.GPUBufferUsage;
  return Boolean(hasVerifiedThreeBridge('meshletCompaction')&&renderer?.backend?.isWebGPUBackend&&
    typeof renderer._attributes?.update==='function'&&typeof renderer.backend.get==='function'&&
    usage?.INDEX&&usage?.STORAGE&&limits&&clusterCount>=MIN_CLUSTERS&&
    clusterCount<=limits.maxComputeWorkgroupsPerDimension&&
    limits.maxStorageBuffersPerShaderStage>=5&&
    indexCount*4<=Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize));
}

export function compactMeshletIndicesReference(indices,clusters,visible){
  const result=[];
  for(let i=0;i<clusters.length;i++){
    if(!visible[i])continue;
    const {firstIndex,indexCount}=clusters[i];
    for(let j=0;j<indexCount;j++)result.push(indices[firstIndex+j]);
  }
  return Uint32Array.from(result);
}

export class GpuMeshletIndexCompaction {
  static extraBytes(indexCount,n){
    // CPU and nominal GPU bytes of two uint32 index arrays, cluster
    // offsets, block offsets, and the single indexed indirect command.
    return 2*(indexCount*8+n*4+Math.ceil(n/BLOCK)*4+20);
  }
  constructor(renderer,index,clusters,visibility){
    const count=index.count,n=clusters.length,blocks=Math.ceil(n/BLOCK);
    if(!canCompactMeshletIndices(renderer,count,n))throw new Error('MESHLET_COMPACTION_UNSUPPORTED');
    this.extraBytes=GpuMeshletIndexCompaction.extraBytes(count,n);
    this.buffers=[];this.passes=[];this.disposed=false;
    const own=b=>{this.buffers.push(b);return b;};
    try{
      this.input=own(new THREE.StorageBufferAttribute(Uint32Array.from(index.array),1));
      this.output=own(new THREE.StorageBufferAttribute(count,1,Uint32Array));
      this.offsets=own(new THREE.StorageBufferAttribute(n,1,Uint32Array));
      this.blocks=own(new THREE.StorageBufferAttribute(blocks,1,Uint32Array));
      this.indirect=own(new THREE.IndirectStorageBufferAttribute(new Uint32Array([0,1,0,0,0]),5));
      // Must happen before the first storage binding, which would otherwise
      // allocate a VERTEX|STORAGE buffer without INDEX usage.
      renderer._attributes.update(this.output,AttributeType.INDEX);
      const buffer=renderer.backend.get(this.output).buffer,usage=globalThis.GPUBufferUsage;
      if(!buffer||(buffer.usage&(usage.INDEX|usage.STORAGE))!==(usage.INDEX|usage.STORAGE))
        throw new Error('MESHLET_INDEX_STORAGE_UNAVAILABLE');

      const commands=storage(visibility,'uint',n*5).toReadOnly(),
        offsets=storage(this.offsets,'uint',n),
        sums=storage(this.blocks,'uint',blocks),
        draw=storage(this.indirect,'uint',5),
        input=storage(this.input,'uint',count).toReadOnly(),
        output=storage(this.output,'uint',count);
      // Each invocation scans only one 64-cluster block. Block totals are
      // scanned separately (at most 128 blocks). Neither scan reorders
      // triangles, and work is linear in cluster count, not index count.
      this.passes.push(Fn(()=>{
        const begin=instanceIndex.mul(BLOCK).toVar(),end=begin.add(BLOCK).min(uint(n)).toVar();
        const sum=uint(0).toVar();
        Loop({start:begin,end,type:'uint',condition:'<'},({i})=>{
          offsets.element(i).assign(sum);
          const base=i.mul(5);
          sum.addAssign(commands.element(base).mul(commands.element(base.add(1))));
        });
        sums.element(instanceIndex).assign(sum);
      })().compute(blocks,[BLOCK]).setName('agentscape-meshlet-block-scan'));
      this.passes.push(Fn(()=>{
        const sum=uint(0).toVar();
        Loop({start:0,end:blocks,type:'uint',condition:'<'},({i})=>{
          const size=sums.element(i).toVar();
          sums.element(i).assign(sum);sum.addAssign(size);
        });
        draw.element(uint(0)).assign(sum);
      })().compute(1,[1]).setName('agentscape-meshlet-scan-totals'));
      // One workgroup per visible cluster, lanes cooperatively copy its
      // original indices into the unique, order-preserving output range.
      this.passes.push(Fn(()=>{
        const cluster=workgroupId.x,base=cluster.mul(5);
        If(commands.element(base.add(1)).equal(uint(1)),()=>{
          const size=commands.element(base).toVar(),first=commands.element(base.add(2)).toVar(),
            dst=sums.element(cluster.div(uint(BLOCK))).add(offsets.element(cluster)).toVar();
          Loop({start:localId.x,end:size,type:'uint',condition:'<',update:BLOCK},({i})=>{
            output.element(dst.add(i)).assign(input.element(first.add(i)));
          });
        });
      })().compute([n,1,1],[BLOCK,1,1]).setName('agentscape-meshlet-scatter-indices'));
    }catch(error){this.dispose();throw error;}
  }
  dispose(){
    if(this.disposed)return;this.disposed=true;
    for(const pass of this.passes)pass.dispose();
    for(const buffer of this.buffers)buffer.dispose();
    this.passes=[];this.buffers=[];
  }
}
