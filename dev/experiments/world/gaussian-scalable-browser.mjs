import * as THREE from 'three/webgpu';
import {createRenderer,disposeOwnedRenderer} from '../../../modules/rendering/createRenderer.js';
import {loadGaussianSplatVisual} from '../../../modules/rendering/loadGaussianSplatVisual.js';
import {parseGaussianHierarchy,selectGaussianHierarchyCut} from '../../../modules/rendering/GaussianHierarchyCut.js';
import {selectMeasuredGaussianCut} from '../../../modules/rendering/GaussianOpticalProfile.js';
import {decodeGaussianPage} from '../../../modules/rendering/GaussianPageManifest.js';
import {packGaussianPages} from '../../../modules/rendering/GaussianPageCut.js';
import {GSMesh} from 'three-gsmesh';
import {releaseGaussianMesh} from '../../../modules/rendering/GaussianMeshStorage.js';
import {disposeObject3D} from '../../../modules/rendering/disposeObject3D.js';
import {referenceRegion,measureGaussianImage} from '../../gaussian-research-metrics.mjs';
const check=(v,m)=>{if(!v)throw Error(m);};
async function hash(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');}

export async function runScalableGaussianCheck({manifest,url,views,width=320,height=180,capacity=131072,profile=false,prioritize=false}){
 const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});renderer.setSize(width,height);document.body.appendChild(renderer.domElement);
 const device=renderer.backend.device,errors=[];device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(55,width/height,.1,1000);scene.background=new THREE.Color(0x101010);
 const m=parseGaussianHierarchy(manifest,url),size=[width,height];
 const pose=v=>{camera.position.fromArray(v.position);camera.up.fromArray(v.up??[0,1,0]);camera.fov=v.fov??55;camera.near=v.near??.1;camera.far=v.far??1000;camera.updateProjectionMatrix();camera.lookAt(...v.target);camera.updateMatrixWorld(true);};
 const capture=async()=>{
   for(let i=0;i<3;i++){renderer.render(scene,camera);await device.queue.onSubmittedWorkDone();}
   const blob=await new Promise(r=>renderer.domElement.toBlob(r)),b=await createImageBitmap(blob),canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d');ctx.drawImage(b,0,0);b.close();return ctx.getImageData(0,0,width,height).data;
 };
 const draw=async()=>{renderer.render(scene,camera);await device.queue.onSubmittedWorkDone();};
 const buildData=async nodes=>{
   const count=nodes.reduce((s,n)=>s+n.page.splatCount,0),data={position:new Float32Array(count*4),color:new Float32Array(count*4),covariance:new Float32Array(count*8),extra:{}};
   if(m.shDegree>=1)data.extra.sh1=new Uint32Array(count*2);if(m.shDegree>=2)data.extra.sh2=new Uint32Array(count*4);if(m.shDegree>=3)data.extra.sh3=new Uint32Array(count*4);
   let offset=0;
   for(let i=0;i<nodes.length;i+=4){
    const pages=await Promise.all(nodes.slice(i,i+4).map(async n=>{
      const res=await fetch(n.page.url+'?reference=1');check(res.ok,'REFERENCE_HTTP');const bytes=new Uint8Array(await res.arrayBuffer());check(bytes.byteLength===n.page.encodedBytes&&await hash(bytes)===n.page.sha256,'REFERENCE_HASH');return decodeGaussianPage({data:bytes,page:n.page});
    }));
    const n=pages.reduce((s,p)=>s+p.position.length/4,0),slice=(a,s)=>a.subarray(offset*s,(offset+n)*s);
    packGaussianPages(pages,{position:slice(data.position,4),color:slice(data.color,4),covariance:slice(data.covariance,8),extra:Object.fromEntries(Object.entries(data.extra).map(([k,a])=>[k,slice(a,k==='sh1'?2:4)]))});offset+=n;
   }
   check(offset===count,'PACK_COUNT');return data;
 };
 let loaded;
 async function reference(nodes,callback){
  const data=await buildData(nodes),ref=new GSMesh(data,{sortIntervalFrames:1});ref.traverse(n=>{if(n.isMesh)n.frustumCulled=false;});scene.add(ref);
  try{return await callback();}finally{if(ref.sortPromise)await ref.sortPromise;ref.removeFromParent();releaseGaussianMesh(ref,data,renderer);disposeObject3D(ref);await device.queue.onSubmittedWorkDone();}
 }
 try{
  const leaves=[...m.nodes.values()].filter(n=>!n.children.length).sort((a,b)=>a.id.localeCompare(b.id));
  const full=new Map();
  await reference(leaves,async()=>{for(const v of views){pose(v);const pixels=await capture();full.set(v.id,{pixels,region:referenceRegion(pixels,width,height)});}});
  check(renderer.info.memory.storageAttributesSize===0,'FULL_REFERENCE_LEAK');
  pose(views[0]);
  loaded=await loadGaussianSplatVisual({source:{format:'gaussian-pages',url,maxResidentSplats:Math.min(capacity,m.sourceCount),gpuResidency:'compact',opticalLod:profile?{maxMAE:12,minSSIM:.92,maxFullMAE:2}:false,
      updateDistance:.05,pixelError:40,visibilityPriority:prioritize,budgetPriority:prioritize?'cost-aware':'error',focus:camera.position.toArray(),maxDecodedBytes:128*1024*1024,maxEncodedBytes:16*1024*1024},renderer});
  scene.add(loaded.object);const initial=loaded.status(),samples=[];
  for(const view of views){
   pose(view);const local=camera.position.toArray(),direction=camera.getWorldDirection(new THREE.Vector3()).toArray(),up=new THREE.Vector3(0,1,0).applyQuaternion(camera.quaternion).toArray();
   const match=profile?selectMeasuredGaussianCut(m.opticalProfile,{width,height,zoom:1,position:local,direction,up,fov:camera.fov,near:camera.near,far:camera.far},{capacity:Math.min(capacity,m.sourceCount),maxMAE:12,minSSIM:.92,maxFullMAE:2}):{status:'disabled'};
   const bias=prioritize?n=>{const c=n.bounds.min.map((x,i)=>(x+n.bounds.max[i])*.5-local[i]),d=Math.hypot(...c);return !d||direction.reduce((s,v,i)=>s+v*c[i],0)/d>=.15?2:1;}:null;
   const expected=match.target?match:selectGaussianHierarchyCut(m.roots,local,{projectionScale:height/(2*Math.tan(camera.fov*Math.PI/360)),pixelError:40,capacity:Math.min(capacity,m.sourceCount),priorityBias:bias,budgetPriority:prioritize?'cost-aware':'error'});
   const start=performance.now();let state;
   for(let i=0;i<600;i++){
    state=loaded.update(camera);await draw();
    if(state.status==='page-failed')throw Error('GS_REAL_PAGE_FAILED');
    if(['ready','budget-limited'].includes(state.status)&&state.stream.pending===0&&state.activeSplats===expected.count)break;
    await new Promise(r=>setTimeout(r,4));
   }
   state=loaded.status();check(['ready','budget-limited'].includes(state.status)&&state.activeSplats===expected.count&&state.allocatedSlots===expected.count,'GS_REAL_CUT_NOT_READY '+JSON.stringify(state));
   if(profile)check(state.optical.status===match.status&&(!match.target||state.optical.activeMatch),'OPTICAL_MATCH_NOT_ACTIVE');
   const pixels=await capture(),memory=renderer.info.memory.storageAttributesSize,elapsedMs=performance.now()-start;
   loaded.object.visible=false;
   const nodes=[...expected.target.values()].sort((a,b)=>a.id.localeCompare(b.id)),same=await reference(nodes,capture);
   const sameDiff=measureGaussianImage(same,pixels,width,height,referenceRegion(same,width,height));
   check(sameDiff.full.sumAbs===0,'GS_REAL_SAME_CUT_MISMATCH '+JSON.stringify(sameDiff));
   check(renderer.info.memory.storageAttributesSize===memory,'REFERENCE_GPU_LEAK');
   loaded.object.visible=true;
   const ref=full.get(view.id),metrics=measureGaussianImage(ref.pixels,pixels,width,height,ref.region);
   samples.push({viewId:view.id,active:state.activeSplats,allocatedSlots:state.allocatedSlots,storageBytes:memory,elapsedMs,status:state.status,depths:state.activeLevels,optical:state.optical,metrics,
     downloaded:state.pipeline.downloaded,sameCutDifference:sameDiff.full.sumAbs});
  }
  loaded.object.removeFromParent();loaded.dispose();await device.queue.onSubmittedWorkDone();
  const s=loaded.status();check(s.stream.reservedBytes===0&&s.pipeline.encodedBytes===0&&renderer.info.memory.storageAttributesSize===0,'GS_REAL_CLOSE_LEAK');
  check(!errors.length,'GS_REAL_GPU_ERRORS '+errors.join(';'));
  return {info,sourceCount:m.sourceCount,width,height,capacity,initial:{active:initial.activeSplats,allocatedSlots:initial.allocatedSlots},samples,closed:{decoded:s.stream.reservedBytes,encoded:s.pipeline.encodedBytes,storage:renderer.info.memory.storageAttributesSize},errors};
 }finally{loaded?.dispose();renderer.domElement.remove();await disposeOwnedRenderer(renderer);}
}
