import * as THREE from 'three/webgpu';
import { Fn, If, atomicAdd, atomicStore, float, instanceIndex, storage, uint, uniform, uniformArray } from 'three/tsl';

import { safeOpaqueMesh, visibleInScene } from './HiZOcclusion.js';

const MIN_INSTANCES=256;
const GROUP_SIZE=64;
const defaultHook=THREE.Object3D.prototype.onBeforeRender;
const defaultAfterHook=THREE.Object3D.prototype.onAfterRender;

// Opt-in, opaque static batches only. Keep shadow casters on Three's native
// path: an instance outside the camera may still cast a visible shadow.
export function canGpuCullStaticInstances(mesh,renderer,{minInstances=MIN_INSTANCES}={}){
  const g=mesh?.geometry,m=mesh?.material,device=renderer?.backend?.device;
  if(renderer?.backend?.isWebGPUBackend!==true||typeof renderer.compute!=='function'||!device?.limits)return false;
  if(!mesh?.isInstancedMesh||!Number.isSafeInteger(mesh.count)||mesh.count<minInstances||mesh.count>mesh.instanceMatrix?.count||
    mesh.castShadow||mesh.frustumCulled===false||mesh.matrixWorldAutoUpdate===false||mesh.morphTexture||mesh.onBeforeRender!==defaultHook||mesh.onAfterRender!==defaultAfterHook||
    mesh.instanceMatrix.usage!==THREE.StaticDrawUsage||!(mesh.instanceMatrix.array instanceof Float32Array))return false;
  if(mesh.instanceColor&&(mesh.instanceColor.itemSize!==3||mesh.instanceColor.count<mesh.count||
    mesh.instanceColor.usage!==THREE.StaticDrawUsage||!(mesh.instanceColor.array instanceof Float32Array)))return false;
  if(!g?.attributes.position||g.indirect||g.isInstancedBufferGeometry||
    g.drawRange.start!==0||g.drawRange.count<(g.index?.count??g.attributes.position.count)||Object.keys(g.morphAttributes).length||
    Object.values(g.attributes).some(a=>a.isInstancedBufferAttribute||a.isStorageBufferAttribute||a.isInterleavedBufferAttribute))return false;
  if(!m||Array.isArray(m)||!(m.isMeshStandardMaterial||m.isMeshBasicMaterial)||m.isNodeMaterial||
    m.transparent||m.transmission>0||m.wireframe||m.displacementMap||m.alphaHash||m.onBeforeCompile!==THREE.Material.prototype.onBeforeCompile)return false;
  const limits=device.limits,n=mesh.count;
  return n*64<=Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize)&&
    Math.ceil(n/GROUP_SIZE)<=limits.maxComputeWorkgroupsPerDimension&&
    GROUP_SIZE<=Math.min(limits.maxComputeInvocationsPerWorkgroup,limits.maxComputeWorkgroupSizeX)&&
    limits.maxStorageBuffersPerShaderStage>=(mesh.instanceColor?7:5);
}

// The AABB transformed by each original instance matrix is conservative even
// for nonuniform scale and shear. Use local planes (VP * source.matrixWorld)
// so moving/rotating/scaling a whole environment needs no buffer re-upload.
export function buildStaticInstanceBounds(mesh){
  const g=mesh.geometry;
  if(!g.boundingBox)g.computeBoundingBox();
  const box=new THREE.Box3(),matrix=new THREE.Matrix4(),center=new THREE.Vector3(),extent=new THREE.Vector3();
  const bounds=new Float32Array(mesh.count*8);
  for(let i=0;i<mesh.count;i++){
    mesh.getMatrixAt(i,matrix);
    box.copy(g.boundingBox).applyMatrix4(matrix);
    box.getCenter(center);box.getSize(extent).multiplyScalar(.5);
    if(![...center,...extent].every(Number.isFinite))throw new Error('GPU_STATIC_BOUNDS_INVALID');
    const j=i*8;
    for(let k=0;k<3;k++){
      const c=center.getComponent(k),e=extent.getComponent(k);
      bounds[j+k]=c;
      // Account for Float32 rounding of the center/extent.
      bounds[j+4+k]=e+(Math.abs(c)+e+1)*1e-6;
      if(!Number.isFinite(bounds[j+k])||!Number.isFinite(bounds[j+4+k]))throw new Error('GPU_STATIC_BOUNDS_INVALID');
    }
  }
  return bounds;
}
export function visibleStaticInstanceIndices(bounds,frustum){
  const visible=[];
  for(let i=0;i<bounds.length/8;i++){
    const j=i*8;
    if(frustum.planes.every(({normal:n,constant:c})=>
      n.x*bounds[j]+n.y*bounds[j+1]+n.z*bounds[j+2]+c+
      Math.abs(n.x)*bounds[j+4]+Math.abs(n.y)*bounds[j+5]+Math.abs(n.z)*bounds[j+6]>=0))visible.push(i);
  }
  return visible;
}

function drawState(source){
  const g=source.geometry;
  return {geometry:g,index:g.index,indexVersion:g.index?.version,attributes:Object.entries(g.attributes).map(([key,a])=>[key,a,a.version]),
    matrix:source.instanceMatrix,matrixVersion:source.instanceMatrix.version,color:source.instanceColor,colorVersion:source.instanceColor?.version,count:source.count};
}
function stateMatches(source,state){
  const g=source.geometry;
  return g===state.geometry&&g.index===state.index&&g.index?.version===state.indexVersion&&
    Object.keys(g.attributes).length===state.attributes.length&&state.attributes.every(([key,a,v])=>g.attributes[key]===a&&a.version===v)&&
    source.instanceMatrix===state.matrix&&source.instanceMatrix.version===state.matrixVersion&&
    source.instanceColor===state.color&&source.instanceColor?.version===state.colorVersion&&source.count===state.count;
}

export class GpuStaticInstanceBatch {
  constructor(source,renderer){
    if(!canGpuCullStaticInstances(source,renderer))throw new Error('GPU_STATIC_BATCH_UNSUPPORTED');
    this.source=source;this.renderer=renderer;this.state=drawState(source);
    this.bounds=buildStaticInstanceBounds(source);
    this.frustum=new THREE.Frustum();this.clip=new THREE.Matrix4();this.previousClip=new THREE.Matrix4();this.clipNode=uniform(this.clip);this.previousHizRevision=null;
    this.planes=Array.from({length:6},()=>new THREE.Vector4());
    this.disposed=false;this.computed=false;this.dispatches=0;this.active=false;this.dirty=false;
    const n=source.count,geometry=source.geometry.clone(),buffers=[];
    this.proxy=new THREE.InstancedMesh(geometry,source.material,n);
    this.proxy.name=source.name+' [GPU]';this.proxy.frustumCulled=false;
    this.proxy.matrixAutoUpdate=false;this.proxy.userData.navigationIgnore=true;
    const addBuffer=buffer=>{buffers.push(buffer);return buffer;};
    this.buffers=buffers;
    try{
      // Source arrays are immutable GPU inputs. Outputs are storage attributes
      // also consumed by Three's normal instance matrix/color vertex path.
      const matrices=addBuffer(new THREE.StorageBufferAttribute(source.instanceMatrix.array.slice(0,n*16),16));
      this.proxy.instanceMatrix.dispose();
      this.proxy.instanceMatrix=new THREE.StorageInstancedBufferAttribute(n,16);
      const colors=source.instanceColor?addBuffer(new THREE.StorageBufferAttribute(source.instanceColor.array.slice(0,n*3),3)):null;
      if(colors)this.proxy.instanceColor=new THREE.StorageInstancedBufferAttribute(n,3);
      const bounds=addBuffer(new THREE.StorageBufferAttribute(this.bounds,4));
      const indirect=addBuffer(new THREE.IndirectStorageBufferAttribute(new Uint32Array(geometry.index?[geometry.index.count,0,0,0,0]:[geometry.attributes.position.count,0,0,0]),geometry.index?5:4));
      geometry.setIndirect(indirect);this.indirect=indirect;
      const input=storage(matrices,'mat4',n).toReadOnly(),output=storage(this.proxy.instanceMatrix,'mat4',n);
      const colorInput=colors?storage(colors,'vec3',n).toReadOnly():null;
      const colorOutput=colors?storage(this.proxy.instanceColor,'vec3',n):null;
      const boxes=storage(bounds,'vec4',n*2).toReadOnly(),planes=uniformArray(this.planes,'vec4');
      const command=storage(indirect,'uint',indirect.array.length).toAtomic();
      this.reset=Fn(()=>{atomicStore(command.element(uint(1)),uint(0));})().compute(1).setName('agentscape-static-reset');
      this.makeCompact=hiz=>Fn(()=>{
        const center=boxes.element(instanceIndex.mul(uint(2))).xyz;
        const extent=boxes.element(instanceIndex.mul(uint(2)).add(uint(1))).xyz;
        let inside=null;
        for(let i=0;i<6;i++){
          const plane=planes.element(uint(i));
          const pass=plane.xyz.dot(center).add(plane.w).add(plane.xyz.abs().dot(extent)).greaterThanEqual(float(0));
          inside=inside?inside.and(pass):pass;
        }
        if(hiz){
          // Avoid evaluating projected bounds for instances outside the
          // frustum. Non-opaque or custom depth materials stay frustum-only.
          const retained=inside.toVar();
          If(retained,()=>{If(hiz.occluded(this.clipNode,center,extent),()=>{retained.assign(false);});});
          inside=retained;
        }
        If(inside,()=>{
          const slot=atomicAdd(command.element(uint(1)),uint(1)).toVar();
          output.element(slot).assign(input.element(instanceIndex));
          if(colorOutput)colorOutput.element(slot).assign(colorInput.element(instanceIndex));
        });
      })().compute(n,[GROUP_SIZE]).setName(hiz?'agentscape-static-hiz-compact':'agentscape-static-compact');
      this.compact=this.makeCompact(null);
    }catch(error){this.dispose();throw error;}
  }

  prepare(camera,hiz=null){
    const s=this.source,r=this.renderer;
    if(this.disposed||!s.parent||!s.visible||!camera.layers.test(s.layers)||
       !canGpuCullStaticInstances(s,r)||!stateMatches(s,this.state))return false;
    if(!visibleInScene(s,camera))return false;
    s.updateWorldMatrix(true,false);
    camera.updateWorldMatrix(true,false);
    this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(s.matrixWorld);
    if(hiz&&(!safeOpaqueMesh(s,{allowInstanced:true})||
      r.backend.device.limits.maxStorageBuffersPerShaderStage<(s.instanceColor?8:6)))hiz=null;
    this.currentHizRevision=hiz?.revision??null;
    this.dirty=!this.computed||!this.previousClip.equals(this.clip)||this.hizBuffer!==hiz?.buffer||
      this.previousHizRevision!==this.currentHizRevision;
    if(this.hizBuffer!==hiz?.buffer){
      this.hizCompact?.dispose();this.hizCompact=null;this.hizBuffer=hiz?.buffer;
      if(hiz)this.hizCompact=this.makeCompact(hiz);
    }
    if(this.dirty){
      this.frustum.setFromProjectionMatrix(this.clip,r.coordinateSystem,camera.reversedDepth);
      for(let i=0;i<6;i++){
        const {normal,constant}=this.frustum.planes[i];this.planes[i].set(normal.x,normal.y,normal.z,constant);
      }
    }
    const proxy=this.proxy;
    proxy.matrix.copy(s.matrix);proxy.matrixWorldNeedsUpdate=true;
    proxy.material=s.material;proxy.layers.mask=s.layers.mask;proxy.renderOrder=s.renderOrder;
    proxy.receiveShadow=s.receiveShadow;proxy.visible=true;
    this.active=true;s.parent.add(proxy);s.visible=false;
    return true;
  }
  commitCompute(){
    this.previousClip.copy(this.clip);this.previousHizRevision=this.currentHizRevision;this.computed=true;this.dispatches++;this.dirty=false;
  }
  restore(){
    if(this.active)this.source.visible=true;
    this.active=false;this.proxy?.removeFromParent();
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.restore();
    this.reset?.dispose();this.compact?.dispose();this.hizCompact?.dispose();
    this.proxy?.dispose();this.proxy?.geometry.dispose();
    for(const buffer of this.buffers??[])buffer.dispose();
  }
}

// Renderer-scoped adapter. No persistent proxy enters the authoritative
// world graph; capture, picking, export and physics see the original mesh.
export class GpuStaticInstances {
  constructor(renderer,batches=[],onError=()=>{}){
    this.renderer=renderer;this.batches=[];this.failures=0;this.computePasses=0;this.activeBatches=0;this.onError=onError;
    for(const source of new Set(batches)){
      if(!canGpuCullStaticInstances(source,renderer))continue;
      try{this.batches.push(new GpuStaticInstanceBatch(source,renderer));}
      catch(error){this.failures++;this.onError(error);}
    }
  }
  render(camera,draw,{hiz=null}={}){
    const r=this.renderer;
    this.activeBatches=0;
    if(!this.batches.length||camera.isArrayCamera||r.xr?.isPresenting||r.reversedDepthBuffer===true||camera.reversedDepth||r.logarithmicDepthBuffer)return draw();
    if(camera.coordinateSystem!==r.coordinateSystem){camera.coordinateSystem=r.coordinateSystem;camera.updateProjectionMatrix();}
    const active=[];
    try{
      for(const batch of this.batches){
        if(batch.disposed)continue;
        try{if(batch.prepare(camera,hiz))active.push(batch);}
        catch(error){batch.dispose();this.failures++;this.onError(error);}
      }
      const dirty=active.filter(batch=>batch.dirty);
      if(dirty.length){
        try{
          // One compute submission for all dirty batches. Reset precedes
          // compaction for each command; graphics consumes the GPU outputs.
          r.compute(dirty.flatMap(batch=>[batch.reset,batch.hizCompact??batch.compact]));
          this.computePasses++;
          for(const batch of dirty)batch.commitCompute();
        }catch(error){
          // No stale or partially compacted command may reach a draw.
          for(const batch of dirty)batch.dispose();
          this.failures++;this.onError(error);
        }
      }
      this.activeBatches=active.filter(batch=>batch.active).length;
      return draw();
    }finally{for(const batch of active)batch.restore();}
  }
  diagnostics(){
    const live=this.batches.filter(b=>!b.disposed);
    return {batches:live.length,sourceInstances:live.reduce((n,b)=>n+b.state.count,0),dispatches:live.reduce((n,b)=>n+b.dispatches,0),computePasses:this.computePasses,occlusionBatches:live.filter(b=>b.hizCompact).length,activeBatches:this.activeBatches,failures:this.failures};
  }
  dispose(){for(const batch of this.batches)batch.dispose();this.batches=[];}
}
