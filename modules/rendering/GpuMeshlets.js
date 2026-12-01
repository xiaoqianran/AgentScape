import * as THREE from 'three/webgpu';
import { Fn, If, float, instanceIndex, storage, uint, uniform, uniformArray } from 'three/tsl';
import { HiZOcclusion, safeOpaqueMesh, visibleInScene } from './HiZOcclusion.js';

const GROUP_SIZE=64,MIN_TRIANGLES=512,MAX_CLUSTERS=8192,MAX_EXTRA_BYTES=64*1024*1024;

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
  constructor(source,renderer){
    if(!eligible(source,renderer))throw new Error('MESHLET_UNSUPPORTED');
    this.source=source;this.renderer=renderer;this.state=geometryState(source.geometry);
    const {clusters,bounds}=buildMeshlets(source.geometry),n=clusters.length,limits=renderer.backend.device.limits;
    if(!n||n>MAX_CLUSTERS||n*32>Math.min(limits.maxBufferSize,limits.maxStorageBufferBindingSize)||
      Math.ceil(n/GROUP_SIZE)>limits.maxComputeWorkgroupsPerDimension)throw new Error('MESHLET_DEVICE_LIMIT');
    this.extraBytes=2*(geometryBytes(source.geometry)+bounds.byteLength+n*20);
    this.clusters=clusters;this.bounds=bounds;this.disposed=false;this.active=false;this.dispatches=0;
    this.clip=new THREE.Matrix4();this.clipNode=uniform(this.clip);
    this.frustum=new THREE.Frustum();this.planes=Array.from({length:6},()=>new THREE.Vector4());
    try{
      this.geometry=source.geometry.clone();
      this.boxes=new THREE.StorageBufferAttribute(bounds,4);
      this.indirect=new THREE.IndirectStorageBufferAttribute(new Uint32Array(clusters.flatMap(c=>[c.indexCount,1,c.firstIndex,0,0])),5);
      this.geometry.setIndirect(this.indirect,clusters.map((_,i)=>i*20));
      this.frustumPass=this.makePass(null);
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
    this.frustum.setFromProjectionMatrix(this.clip,r.coordinateSystem,camera.reversedDepth);
    for(let i=0;i<6;i++){const p=this.frustum.planes[i];this.planes[i].set(p.normal.x,p.normal.y,p.normal.z,p.constant);}
    if(this.hizBuffer!==hiz?.buffer){
      this.hizPass?.dispose();this.hizPass=null;this.hizBuffer=hiz?.buffer;
      if(hiz)this.hizPass=this.makePass(hiz);
    }
    // Swap only for the synchronous draw. Object identity/order, layers,
    // transforms, materials and original authoritative geometry are intact.
    s.geometry=this.geometry;this.active=true;
    return this.hizPass??this.frustumPass;
  }
  restore(){if(this.active){this.source.geometry=this.state.g;this.active=false;}}
  dispose(){
    if(this.disposed)return;this.disposed=true;this.restore();
    this.hizPass?.dispose();this.frustumPass?.dispose();this.geometry?.dispose();this.boxes?.dispose();this.indirect?.dispose();
  }
}

export class GpuMeshlets {
  constructor(renderer,meshes=[],occluders=[],onError=()=>{}){
    this.renderer=renderer;this.onError=onError;this.batches=[];this.failures=0;this.activeBatches=0;this.computePasses=0;this.skippedBudget=0;
    this.hiz=new HiZOcclusion(renderer,occluders.filter(o=>!meshes.includes(o)));
    let reserved=0;
    for(const source of new Set(meshes)){
      if(!eligible(source,renderer))continue;
      if(reserved+2*geometryBytes(source.geometry)>MAX_EXTRA_BYTES){this.skippedBudget++;continue;}
      try{
        const batch=new GpuMeshletBatch(source,renderer);
        if(reserved+batch.extraBytes>MAX_EXTRA_BYTES){batch.dispose();this.skippedBudget++;continue;}
        this.batches.push(batch);reserved+=batch.extraBytes;
      }catch(error){this.failures++;this.onError(error);}
    }
  }
  render(camera,draw,{occlusion=false}={}){
    const r=this.renderer;this.activeBatches=0;
    if(!this.batches.some(b=>!b.disposed)||camera.isArrayCamera||r.xr?.isPresenting||camera.reversedDepth||r.reversedDepthBuffer||r.logarithmicDepthBuffer)return draw();
    if(camera.coordinateSystem!==r.coordinateSystem){camera.coordinateSystem=r.coordinateSystem;camera.updateProjectionMatrix();}
    let hiz=null;
    if(occlusion){
      try{if(this.hiz.prepare(camera))hiz=this.hiz;}catch(error){this.hiz.dispose();this.failures++;this.onError(error);}
    }
    const active=[],passes=[];
    try{
      for(const batch of this.batches){
        try{const pass=batch.prepare(camera,hiz);if(pass){active.push(batch);passes.push(pass);}}
        catch(error){batch.dispose();this.failures++;this.onError(error);}
      }
      if(passes.length){
        try{r.compute(passes);this.computePasses++;for(const b of active)b.dispatches++;}
        catch(error){for(const b of active)b.dispose();this.failures++;this.onError(error);}
      }
      this.activeBatches=active.filter(b=>b.active).length;
      return draw();
    }finally{for(const batch of active)batch.restore();}
  }
  diagnostics(){const live=this.batches.filter(b=>!b.disposed);return {batches:live.length,clusters:live.reduce((n,b)=>n+b.clusters.length,0),
    activeBatches:this.activeBatches,computePasses:this.computePasses,failures:this.failures,skippedBudget:this.skippedBudget,extraBytes:live.reduce((n,b)=>n+b.extraBytes,0),hiz:this.hiz.diagnostics()};}
  dispose(){for(const b of this.batches)b.dispose();this.batches=[];this.hiz.dispose();}
}
