import {Group,Vector3} from 'three';
import {GaussianSpatialIndex,gaussianRowFields,createGaussianResidentData,packGaussianRows} from './GaussianSpatialIndex.js';
import {gaussianAdmission} from './GaussianSpzData.js';
import {supportsGaussianStorage,gaussianMeshStorage,releaseGaussianMesh} from './GaussianMeshStorage.js';
import {disposeObject3D} from './disposeObject3D.js';

const fail=code=>Object.assign(new Error(code),{code});
export function createDynamicGaussianLod({full,renderer,GSMesh,options,signal}){
  if(!supportsGaussianStorage(renderer))throw fail('GAUSSIAN_DYNAMIC_BACKEND_UNSUPPORTED');
  const {focus=[0,0,0],cellSize=4,nearDistance=12,farStride=4,maxCells=65536,
    maxResidentSplats,updateDistance=cellSize/2}=options;
  if(!Number.isSafeInteger(maxResidentSplats)||maxResidentSplats<1||
    !Number.isFinite(updateDistance)||updateDistance<=0||!Number.isFinite(nearDistance)||nearDistance<0)throw fail('GAUSSIAN_LOD_OPTIONS_INVALID');
  const capacity=Math.min(full.sourceSplatCount,maxResidentSplats);
  gaussianAdmission(capacity,Infinity,renderer.backend.device.limits);
  const sourceCount=full.sourceSplatCount;
  let index=new GaussianSpatialIndex(full.data,{cellSize,maxCells});
  const cellCount=index.cells.length;
  const select=(point,previous)=>index.select(point,{nearDistance:nearDistance+updateDistance,farStride,capacity,previous});
  const initial=select(focus,null);
  if(initial.status!=='selected')throw fail('GAUSSIAN_LOD_INITIAL_BUDGET');
  const data=createGaussianResidentData(full.data,capacity);
  packGaussianRows(full.data,data,initial.indices);
  signal?.throwIfAborted();
  const mesh=new GSMesh(data,{sortIntervalFrames:1});
  const object=new Group();object.name='GaussianSplatVisual';object.add(mesh);
  mesh.traverse(node=>{if(node.isMesh)node.frustumCulled=false;});
  const local=new Vector3(),last=new Vector3(...focus),selectedFocus=new Vector3(...focus);
  let selected=initial,storage=null,disposed=false,updates=0,reused=0,budgetLimited=0,error=null;
  const payloadBytes=gaussianRowFields(data).reduce((n,[,,array])=>n+array.byteLength,0);
  function status(){return {mode:'dynamic-resident-preview',capacity,cells:cellCount,nearCells:selected.nearCells,
    nearSplats:selected.nearSplats,activeSplats:selected.count,sourceSplats:sourceCount,
    focus:selectedFocus.toArray(),requestedFocus:last.toArray(),cellSize,nearDistance,farStride,updateDistance,updates,reused,budgetLimited,
    payloadBytes,storageBytes:storage?.bytes??null,status:disposed?'closed':error||'ready'};}
  function update(camera){
    if(disposed||!camera?.isCamera)return status();
    object.updateWorldMatrix(true,false);
    camera.getWorldPosition(local);object.worldToLocal(local);
    if(!storage?.complete)storage=gaussianMeshStorage(mesh,data,renderer);
    if(local.distanceToSquared(last)<updateDistance*updateDistance){reused++;return status();}
    // First render allocates the underlying storage. Do not change partially
    // initialized buffers or edit while a depth sort submission is pending.
    if(mesh.sortPromise!==null)return status();
    if(!storage?.complete)return status();
    const next=select(local.toArray(),selected.near);
    last.copy(local);
    if(next.status==='budget-limited'){
      error='budget-limited';budgetLimited++;return status();
    }
    error=null;selectedFocus.copy(local);
    if(next.status==='unchanged'){reused++;return status();}
    packGaussianRows(full.data,data,next.indices);
    for(const attribute of storage.inputs)attribute.needsUpdate=true;
    mesh.needsSort=true;selected=next;updates++;
    return status();
  }
  return {object,format:'spz',sourceSplatCount:sourceCount,
    get splatCount(){return selected.count;},get sampled(){return selected.count!==sourceCount;},
    payloadBytes,get lod(){return status();},status,update,
    dispose(){if(disposed)return;disposed=true;object.remove(mesh);
      try{releaseGaussianMesh(mesh,data,renderer);}finally{disposeObject3D(mesh);storage=null;index=null;full=null;selected={count:selected.count,nearCells:selected.nearCells,nearSplats:selected.nearSplats};}}
  };
}
