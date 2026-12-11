import * as THREE from 'three/webgpu';
import { Fn, If, float, instanceIndex, storage, uint, uniform, uniformArray } from 'three/tsl';
import { HiZOcclusion, safeOpaqueMesh, visibleInScene } from './HiZOcclusion.js';
import { canCompactMeshletIndices, GpuMeshletIndexCompaction } from './GpuMeshletIndexCompaction.js';

const GROUP_SIZE=64,MIN_TRIANGLES=512,MAX_CLUSTERS=8192;
export const MAX_MESHLET_EXTRA_BYTES=64*1024*1024;
const MAX_EXTRA_BYTES=MAX_MESHLET_EXTRA_BYTES;
const AUTO_COMPACT_CLUSTERS=512;

// Preserve the original index buffer, triangle order, winding, vertex
// attributes and material. Clusters are contiguous index ranges, not LODs.
export function buildMeshlets(geometry,{maxVertices=64,maxTriangles=124}={}){
  const index=geometry?.index,position=geometry?.attributes.position;
  if(!index||!position||index.itemSize!==1||position.itemSize!==3||index.count%3||
    !Number.isSafeInteger(maxVertices)||maxVertices<3||maxVertices>256||
    !Number.isSafeInteger(maxTriangles)||maxTriangles<1||maxTriangles>256)throw new Error('MESHLET_INVALID_GEOMETRY');
  const clusters=[],bounds=[],vertices=new Set(),box=new THREE.Box3(),point=new THREE.Vector3();
  const center=new THREE.Vector3(),extent=new THREE.Vector3();let first=0,count=0;
  const flush=()=>{
    if(!count)return;
    box.getCenter(center);box.getSize(extent).multiplyScalar(.5);
    const e=[0,1,2].map(k=>extent.getComponent(k)+(Math.abs(center.getComponent(k))+extent.getComponent(k)+1)*1e-6);
    if(clusters.length>=MAX_CLUSTERS||![center.x,center.y,center.z,...e].every(v=>Number.isFinite(Math.fround(v))))throw new Error('MESHLET_DEVICE_LIMIT');
    clusters.push({firstIndex:first,indexCount:count,vertexCount:vertices.size});
    bounds.push(center.x,center.y,center.z,0,...e,0);
    first+=count;count=0;vertices.clear();box.makeEmpty();
  };
  for(let i=0;i<index.count;i+=3){
    const tri=[index.getX(i),index.getX(i+1),index.getX(i+2)];
    if(tri.some(v=>!Number.isSafeInteger(v)||v<0||v>=position.count))throw new Error('MESHLET_INVALID_INDEX');
    const added=new Set(tri.filter(v=>!vertices.has(v))).size;
    if(count&&(count/3>=maxTriangles||vertices.size+added>maxVertices))flush();
    for(const v of tri){
      vertices.add(v);point.fromBufferAttribute(position,v);
      if(![point.x,point.y,point.z].every(Number.isFinite))throw new Error('MESHLET_INVALID_POSITION');
      box.expandByPoint(point);
    }
    count+=3;
  }
  flush();
  return {clusters,bounds:new Float32Array(bounds)};
}

function geometryBytes(g){return g.index.array.byteLength+Object.values(g.attributes).reduce((n,a)=>n+a.array.byteLength,0);}
// Only the retained independent arrays are charged. A compacted proxy never
// needs a cloned copy of the original index: the compactor owns input/output.
function cloneMeshletGeometry(source,index){
  const proxy=new THREE.BufferGeometry();
  proxy.name=source.name;proxy.userData=source.userData;
  for(const [name,attribute] of Object.entries(source.attributes))proxy.setAttribute(name,attribute.clone());
  proxy.setIndex(index);
  for(const group of source.groups)proxy.addGroup(group.start,group.count,group.materialIndex);
  proxy.boundingBox=source.boundingBox?.clone()??null;proxy.boundingSphere=source.boundingSphere?.clone()??null;
  proxy.setDrawRange(source.drawRange.start,source.drawRange.count);
  return proxy;
}

function eligible(source,renderer){
  const g=source?.geometry,limits=renderer?.backend?.device?.limits;
  return Boolean(renderer?.backend?.isWebGPUBackend&&typeof renderer.compute==='function'&&limits&&
    safeOpaqueMesh(source)&&!source.castShadow&&source.frustumCulled!==false&&g.index&&g.index.count/3>=MIN_TRIANGLES&&
    g.index.usage===THREE.StaticDrawUsage&&Object.values(g.attributes).every(a=>a.usage===THREE.StaticDrawUsage)&&
    geometryBytes(g)*2<=MAX_EXTRA_BYTES&&[g.index,...Object.values(g.attributes)].every(a=>a.array.byteLength<=limits.maxBufferSize)&&
    limits.maxComputeInvocationsPerWorkgroup>=GROUP_SIZE&&limits.maxComputeWorkgroupSizeX>=GROUP_SIZE&&limits.maxStorageBuffersPerShaderStage>=3);
}

function geometryState(g){return {g,index:g.index,indexVersion:g.index.version,attributes:Object.entries(g.attributes).map(([key,a])=>[key,a,a.version])};}
function sameGeometry(g,s){return g===s.g&&g.index===s.index&&g.index.version===s.indexVersion&&
  Object.keys(g.attributes).length===s.attributes.length&&s.attributes.every(([key,a,v])=>g.attributes[key]===a&&a.version===v);}

export class GpuMeshletBatch {
  constructor(source,renderer,{compactIndices='auto',availableBytes=MAX_EXTRA_BYTES}={}){
    if(!eligible(source,renderer))throw new Error('MESHLET_UNSUPPORTED');
    this.source=source;this.renderer=renderer;this.state=geometryState(source.geometry);
    const {clusters,bounds}=buildMeshlets(source.geometry),n=clusters.length,limits=renderer.backend.device.limits;
    if(!n||n>MAX_CLUSTERS||n*32>Math.min(limits.maxBufferSize,limits.maxStorageBufferBindingSize)||
      Math.ceil(n/GROUP_SIZE)>limits.maxComputeWorkgroupsPerDimension)throw new Error('MESHLET_DEVICE_LIMIT');
    const originalIndexBytes=source.geometry.index.array.byteLength;
    this.extraBytes=2*(geometryBytes(source.geometry)-originalIndexBytes+bounds.byteLength+n*20);
    this.clusters=clusters;this.bounds=bounds;this.disposed=false;this.active=false;this.dispatches=0;
    this.clip=new THREE.Matrix4();this.previousClip=new THREE.Matrix4();this.computed=false;this.previousHizRevision=null;this.dirty=false;this.clipNode=uniform(this.clip);
    this.frustum=new THREE.Frustum();this.planes=Array.from({length:6},()=>new THREE.Vector4());
    try{
      this.boxes=new THREE.StorageBufferAttribute(bounds,4);
      this.indirect=new THREE.IndirectStorageBufferAttribute(new Uint32Array(clusters.flatMap(c=>[c.indexCount,1,c.firstIndex,0,0])),5);
      this.frustumPass=this.makePass(null);
      this.compactionFallback=null;
      const compactBytes=GpuMeshletIndexCompaction.extraBytes(source.geometry.index.count,n);
      if((compactIndices===true||compactIndices==='auto'&&n>=AUTO_COMPACT_CLUSTERS)&&canCompactMeshletIndices(renderer,source.geometry.index.count,n)){
        if(this.extraBytes+compactBytes<=availableBytes){
          try{
            this.compaction=new GpuMeshletIndexCompaction(renderer,source.geometry.index,clusters,this.indirect);
            this.extraBytes+=this.compaction.extraBytes;
          }catch(error){this.compaction?.dispose();this.compaction=null;this.compactionFallback=String(error?.message??error);}
        }else this.compactionFallback='budget';
      }
      if(!this.compaction)this.extraBytes+=2*originalIndexBytes;
      this.geometry=cloneMeshletGeometry(source.geometry,this.compaction?.output??source.geometry.index.clone());
      this.geometry.setIndirect(this.compaction?.indirect??this.indirect,this.compaction?0:clusters.map((_,i)=>i*20));
    }catch(error){this.dispose();throw error;}
  }
  makePass(hiz){
    const n=this.clusters.length,boxes=storage(this.boxes,'vec4',n*2).toReadOnly(),
      planes=uniformArray(this.planes,'vec4'),command=storage(this.indirect,'uint',n*5),clip=this.clipNode;
    return Fn(()=>{
      const center=boxes.element(instanceIndex.mul(2)).xyz,extent=boxes.element(instanceIndex.mul(2).add(1)).xyz;
      let inside=null;
      for(let i=0;i<6;i++){
        const p=planes.element(uint(i));
        const pass=p.xyz.dot(center).add(p.w).add(p.xyz.abs().dot(extent)).greaterThanEqual(float(0));
        inside=inside?inside.and(pass):pass;
      }
      const visible=uint(0).toVar();
      If(inside,()=>{
        visible.assign(1);
        if(hiz)If(hiz.occluded(clip,center,extent),()=>{visible.assign(0);});
      });
      command.element(instanceIndex.mul(5).add(1)).assign(visible);
    })().compute(n,[GROUP_SIZE]).setName(hiz?'agentscape-meshlet-hiz':'agentscape-meshlet-frustum');
  }
  prepare(camera,hiz){
    const s=this.source,r=this.renderer;
    if(this.disposed||!eligible(s,r)||!sameGeometry(s.geometry,this.state)||!visibleInScene(s,camera))return null;
    s.updateWorldMatrix(true,false);camera.updateWorldMatrix(true,false);
    this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(s.matrixWorld);
    this.currentHizRevision=hiz?.revision??null;
    this.dirty=!this.computed||!this.previousClip.equals(this.clip)||this.hizBuffer!==hiz?.buffer||
      this.previousHizRevision!==this.currentHizRevision;
    this.frustum.setFromProjectionMatrix(this.clip,r.coordinateSystem,camera.reversedDepth);
    for(let i=0;i<6;i++){const p=this.frustum.planes[i];this.planes[i].set(p.normal.x,p.normal.y,p.normal.z,p.constant);}
    if(this.hizBuffer!==hiz?.buffer){
      this.hizPass?.dispose();this.hizPass=null;this.hizBuffer=hiz?.buffer;
      if(hiz)this.hizPass=this.makePass(hiz);
    }
    // Swap only for the synchronous draw. Object identity/order, layers,
    // transforms, materials and original authoritative geometry are intact.
    s.geometry=this.geometry;this.active=true;
    return this.dirty?[this.hizPass??this.frustumPass,...(this.compaction?.passes??[])]:[];
  }
  commitCompute(){
    this.previousClip.copy(this.clip);this.previousHizRevision=this.currentHizRevision;
    this.computed=true;this.dispatches++;this.dirty=false;
  }
  restore(){if(this.active){this.source.geometry=this.state.g;this.active=false;}}
  dispose(){
    if(this.disposed)return;this.disposed=true;this.restore();
    this.hizPass?.dispose();this.frustumPass?.dispose();this.geometry?.dispose();this.compaction?.dispose();this.boxes?.dispose();this.indirect?.dispose();
  }
}

export class GpuMeshlets {
  constructor(renderer,meshes=[],occluders=[],onError=()=>{},{compactIndices='auto',maxExtraBytes=MAX_EXTRA_BYTES}={}){
    this.renderer=renderer;this.onError=onError;this.batches=[];this.failures=0;this.activeBatches=0;this.computePasses=0;this.skippedBudget=0;
    this.hiz=new HiZOcclusion(renderer,occluders.filter(o=>!meshes.includes(o)));
    if(!Number.isSafeInteger(maxExtraBytes)||maxExtraBytes<0||maxExtraBytes>MAX_EXTRA_BYTES)throw new RangeError('MESHLET_BUDGET_INVALID');
    this.maxExtraBytes=maxExtraBytes;this.compactIndices=compactIndices;
    for(const source of new Set(meshes))this.add(source);
  }
  get reservedBytes(){return this.batches.reduce((n,b)=>n+(b.disposed?0:b.extraBytes),0);}
  add(source,{maxAdmissionBytes=Infinity}={}){
    if(this.batches.some(b=>b.source===source)||!eligible(source,this.renderer))return null;
    const available=Math.min(this.maxExtraBytes-this.reservedBytes,maxAdmissionBytes);
    if(2*geometryBytes(source.geometry)>available){this.skippedBudget++;return null;}
    try{
      const batch=new GpuMeshletBatch(source,this.renderer,{compactIndices:this.compactIndices,availableBytes:available});
      if(batch.extraBytes>available){batch.dispose();this.skippedBudget++;return null;}
      this.batches.push(batch);return batch;
    }catch(error){this.failures++;this.onError(error);return null;}
  }
  remove(source){
    const index=this.batches.findIndex(b=>b.source===source);
    if(index<0)return false;
    this.batches[index].dispose();this.batches.splice(index,1);return true;
  }
  // Optional camera-driven admission. Nonresident meshes are untouched and
  // remain visible through Three's ordinary rendering path.
  updateResidency(camera,candidates,{maxBatches=8,maxAdmissions=2}={}){
    if(!Number.isSafeInteger(maxBatches)||maxBatches<1||maxBatches>128||
      !Number.isSafeInteger(maxAdmissions)||maxAdmissions<1||maxAdmissions>16||
      !Array.isArray(candidates)||candidates.length>4096)throw new RangeError('MESHLET_RESIDENCY_OPTIONS');
    this.residencyAttempts??=new WeakMap();
    if(!camera?.isCamera||camera.isArrayCamera||camera.reversedDepth)return this.diagnostics();
    if(camera.coordinateSystem!==this.renderer.coordinateSystem){camera.coordinateSystem=this.renderer.coordinateSystem;camera.updateProjectionMatrix();}
    camera.updateWorldMatrix(true,false);
    const position=camera.getWorldPosition(new THREE.Vector3()),center=new THREE.Vector3();
    const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),camera.coordinateSystem,camera.reversedDepth);
    const ranked=[];
    for(const source of new Set(candidates)){
      if(!eligible(source,this.renderer)||!visibleInScene(source,camera))continue;
      source.updateWorldMatrix(true,false);
      if(!frustum.intersectsObject(source))continue;
      center.copy(source.geometry.boundingSphere.center).applyMatrix4(source.matrixWorld);
      ranked.push({source,distance:center.distanceToSquared(position)});
    }
    ranked.sort((a,b)=>a.distance-b.distance);
    const wanted=new Set(ranked.slice(0,maxBatches).map(r=>r.source));
    let evicted=0,admitted=0,attempts=0;
    for(const batch of [...this.batches]){
      if(!wanted.has(batch.source)||batch.disposed||!sameGeometry(batch.source.geometry,batch.state)){this.remove(batch.source);evicted++;}
    }
    for(const source of wanted){
      if(this.batches.some(b=>b.source===source)||attempts>=maxAdmissions)continue;
      const available=this.maxExtraBytes-this.reservedBytes,prior=this.residencyAttempts.get(source);
      if(prior&&prior.available===available&&sameGeometry(source.geometry,prior.state))continue;
      attempts++;
      if(this.add(source)){admitted++;this.residencyAttempts.delete(source);}
      else this.residencyAttempts.set(source,{available,state:geometryState(source.geometry)});
    }
    const totals=this.residencyStats??{admissions:0,evictions:0,attempts:0};
    this.residencyStats={admissions:totals.admissions+admitted,evictions:totals.evictions+evicted,attempts:totals.attempts+attempts,
      candidates:candidates.length,visible:ranked.length,target:wanted.size,lastAdmissions:admitted,lastEvictions:evicted};
    return this.diagnostics();
  }
  render(camera,draw,{occlusion=false,externalCandidates=false,hizOverride=null}={}){
    const r=this.renderer;this.activeBatches=0;
    if((!this.batches.some(b=>!b.disposed)&&!externalCandidates)||camera.isArrayCamera||r.xr?.isPresenting||camera.reversedDepth||r.reversedDepthBuffer||r.logarithmicDepthBuffer)return draw(null);
    if(camera.coordinateSystem!==r.coordinateSystem){camera.coordinateSystem=r.coordinateSystem;camera.updateProjectionMatrix();}
    let hiz=hizOverride;
    if(occlusion&&!hiz){
      try{if(this.hiz.prepare(camera))hiz=this.hiz;}catch(error){this.hiz.dispose();this.failures++;this.onError(error);}
    }
    const active=[],passes=[];
    try{
      for(const batch of this.batches){
        try{const batchPasses=batch.prepare(camera,hiz);if(batchPasses){active.push(batch);passes.push(...batchPasses);}}
        catch(error){batch.dispose();this.failures++;this.onError(error);}
      }
      if(passes.length){
        try{r.compute(passes);this.computePasses++;for(const b of active)if(b.dirty)b.commitCompute();}
        catch(error){for(const b of active)b.dispose();this.failures++;this.onError(error);}
      }
      this.activeBatches=active.filter(b=>b.active).length;
      return draw(hiz);
    }finally{for(const batch of active)batch.restore();}
  }
  diagnostics(){const live=this.batches.filter(b=>!b.disposed);return {batches:live.length,clusters:live.reduce((n,b)=>n+b.clusters.length,0),
    compactedBatches:live.filter(b=>b.compaction).length,
    indirectCommands:live.reduce((n,b)=>n+(b.compaction?1:b.clusters.length),0),
    compactionFallbacks:live.filter(b=>b.compactionFallback).map(b=>b.compactionFallback),
    dispatches:live.reduce((n,b)=>n+b.dispatches,0),
    activeBatches:this.activeBatches,computePasses:this.computePasses,failures:this.failures,skippedBudget:this.skippedBudget,maxExtraBytes:this.maxExtraBytes,extraBytes:this.reservedBytes,...(this.residencyStats?{residency:{...this.residencyStats}}:{}),hiz:this.hiz.diagnostics()};}
  dispose(){for(const b of this.batches)b.dispose();this.batches=[];this.hiz.dispose();}
}
