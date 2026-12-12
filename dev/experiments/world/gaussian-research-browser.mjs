import * as THREE from 'three/webgpu';
import {createRenderer,disposeOwnedRenderer} from '../../../modules/rendering/createRenderer.js';
import {decodeGaussianPage} from '../../../modules/rendering/GaussianPageManifest.js';
import {parseGaussianHierarchy,selectGaussianHierarchyCut} from '../../../modules/rendering/GaussianHierarchyCut.js';
import {gaussianAdmission} from '../../../modules/rendering/GaussianSpzData.js';
import {packGaussianPages} from '../../../modules/rendering/GaussianPageCut.js';
import {referenceRegion,measureGaussianImage} from '../../gaussian-research-metrics.mjs';
import {GSMesh} from 'three-gsmesh';
import {releaseGaussianMesh} from '../../../modules/rendering/GaussianMeshStorage.js';
import {disposeObject3D} from '../../../modules/rendering/disposeObject3D.js';
const check=(v,m)=>{if(!v)throw Error(m);};
async function hash(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');}
const frontier=(roots,level)=>{
 const out=[];
 function visit(n){if(n.depth>=level||!n.children.length)out.push(n);else n.children.forEach(visit);}
 roots.forEach(visit);return out.sort((a,b)=>a.id.localeCompare(b.id));
};
export async function evaluateGaussianResearch({variants,views,width=640,height=360}){
 const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
 renderer.setSize(width,height);document.body.appendChild(renderer.domElement);
 const device=renderer.backend.device,errors=[];
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(55,width/height,.1,1000);
 scene.background=new THREE.Color(0x101010);
 const output={},reference=new Map();
 async function loadData(nodes,degree){
  const count=nodes.reduce((s,n)=>s+n.page.splatCount,0);
  gaussianAdmission(count,Infinity,device.limits);
  check(count*(64+[0,8,24,40][degree])<=128*1024*1024,'GS_RESEARCH_DECODE_BUDGET');
  const data={position:new Float32Array(count*4),color:new Float32Array(count*4),covariance:new Float32Array(count*8),extra:{}};
  if(degree>=1)data.extra.sh1=new Uint32Array(count*2);
  if(degree>=2)data.extra.sh2=new Uint32Array(count*4);
  if(degree>=3)data.extra.sh3=new Uint32Array(count*4);
  let offset=0;
  for(let start=0;start<nodes.length;start+=4){
   const pages=await Promise.all(nodes.slice(start,start+4).map(async n=>{
    const response=await fetch(n.page.url);check(response.ok,'PAGE_HTTP');
    const bytes=new Uint8Array(await response.arrayBuffer());
    check(bytes.byteLength===n.page.encodedBytes&&await hash(bytes)===n.page.sha256,'PAGE_HASH');
    return decodeGaussianPage({page:n.page,data:bytes});
   }));
   const count=pages.reduce((n,p)=>n+p.position.length/4,0),slice=(array,stride)=>array.subarray(offset*stride,(offset+count)*stride);
   packGaussianPages(pages,{position:slice(data.position,4),color:slice(data.color,4),covariance:slice(data.covariance,8),extra:Object.fromEntries(Object.entries(data.extra).map(([key,a])=>[key,slice(a,key==='sh1'?2:4)]))});
   offset+=count;
  }
  check(offset===data.position.length/4,'GS_RESEARCH_PACK_COUNT');return data;
 }
 function pose(v){
  camera.position.fromArray(v.position);camera.up.fromArray(v.up??[0,1,0]);camera.fov=v.fov??55;
  camera.near=v.near??.1;camera.far=v.far??1000;camera.updateProjectionMatrix();camera.lookAt(...v.target);camera.updateMatrixWorld(true);
 }
 async function withCut(nodes,degree,fn){
  const data=await loadData(nodes,degree),mesh=new GSMesh(data,{sortIntervalFrames:1});
  mesh.traverse(n=>{if(n.isMesh)n.frustumCulled=false;});scene.add(mesh);
  async function capture(view){
   pose(view);const start=performance.now();
   for(let i=0;i<3;i++){renderer.render(scene,camera);await device.queue.onSubmittedWorkDone();if(mesh.sortPromise)await mesh.sortPromise;}
   const ms=(performance.now()-start)/3;
   const blob=await new Promise(r=>renderer.domElement.toBlob(r)),b=await createImageBitmap(blob),canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d');
   ctx.drawImage(b,0,0);b.close();return {pixels:ctx.getImageData(0,0,width,height).data,ms};
  }
  try{return await fn(capture,data.position.length/4);}
  finally{mesh.removeFromParent();releaseGaussianMesh(mesh,data,renderer);disposeObject3D(mesh);await device.queue.onSubmittedWorkDone();check(renderer.info.memory.storageAttributesSize===0,'RESEARCH_GPU_STORAGE_LEAK');}
 }
 try{
  const base=variants.find(v=>v.mode==='moments'),m=parseGaussianHierarchy(base.manifest,base.url);
  await withCut(frontier(m.roots,m.maxDepth),m.shDegree,async capture=>{
   for(const v of views){const {pixels}=await capture(v);reference.set(v.id,{pixels,hash:await hash(pixels),region:referenceRegion(pixels,width,height)});}
  });
  for(const variant of variants){
   const m=parseGaussianHierarchy(variant.manifest,variant.url),rows=[];
   for(let level=0;level<=m.maxDepth;level++){
    const nodes=frontier(m.roots,level),encodedBytes=nodes.reduce((n,node)=>n+node.page.encodedBytes,0);
    await withCut(nodes,m.shDegree,async(capture,count)=>{
     for(const view of views){
      const actual=await capture(view),ref=reference.get(view.id),metrics=measureGaussianImage(ref.pixels,actual.pixels,width,height,ref.region);
      if(level===m.maxDepth)check(metrics.full.sumAbs===0,'FULL_LEAF_REFERENCE_MISMATCH '+variant.mode+' '+view.id);
      rows.push({viewId:view.id,level,count,encodedBytes,referenceHash:ref.hash,metrics,queueMs:actual.ms});
     }
    });
   }
   // Exercise the actual geometric selector under a sub-full budget as
   // well as every uniform depth, including mixed parent/child frontiers.
   const rootCount=m.roots.reduce((n,r)=>n+r.page.splatCount,0),nextCount=frontier(m.roots,1).reduce((n,r)=>n+r.page.splatCount,0);
   const budgets=[Math.min(m.sourceCount,rootCount+Math.ceil((nextCount-rootCount)/2)),Math.max(rootCount,Math.floor(m.sourceCount*.65))];
   for(const [budgetIndex,capacity] of budgets.entries()){
   const mixed=new Map();
   for(const view of views){
    const cut=selectGaussianHierarchyCut(m.roots,view.position,{projectionScale:height/(2*Math.tan((view.fov??55)*Math.PI/360)),pixelError:40,capacity});
    const nodes=[...cut.target.values()].sort((a,b)=>a.id.localeCompare(b.id)),ids=nodes.map(n=>n.id),key=ids.join('|');
    if(!mixed.has(key))mixed.set(key,{nodes,ids,views:[]});mixed.get(key).views.push(view);
   }
   for(const cut of mixed.values())await withCut(cut.nodes,m.shDegree,async(capture,count)=>{
    const encodedBytes=cut.nodes.reduce((n,node)=>n+node.page.encodedBytes,0),depths=[...new Set(cut.nodes.map(n=>n.depth))].sort();
    for(const view of cut.views){const actual=await capture(view),ref=reference.get(view.id);
      rows.push({viewId:view.id,level:-1-budgetIndex,capacity,count,encodedBytes,cutIds:cut.ids,depths,referenceHash:ref.hash,metrics:measureGaussianImage(ref.pixels,actual.pixels,width,height,ref.region),queueMs:actual.ms});}
   });
   }
   // Keep ordering independent of variant-specific map traversal.
   rows.sort((a,b)=>a.level-b.level||views.findIndex(v=>v.id===a.viewId)-views.findIndex(v=>v.id===b.viewId));
   output[variant.mode]={rows,leafHash:variant.leafHash,cutHash:variant.cutHash,buildMs:variant.buildMs,released:true};
  }
  check(!errors.length,'RESEARCH_GPU_ERRORS '+errors.join(';'));
  return {backend:info,variants:output,errors};
 }finally{reference.clear();renderer.domElement.remove();await disposeOwnedRenderer(renderer);}
}
