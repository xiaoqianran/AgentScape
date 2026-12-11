import * as THREE from 'three/webgpu';
import {createRenderer,disposeOwnedRenderer} from '../../../modules/rendering/createRenderer.js';
import {WebGpuPostFxPipeline} from '../../../modules/rendering/WebGpuPostFxPipeline.js';
import {GpuMeshlets} from '../../../modules/rendering/GpuMeshlets.js';
const check=(v,m)=>{if(!v)throw Error(m);};
export async function runTemporalMeshletCheck(){
 const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
 renderer.setSize(640,360);document.body.appendChild(renderer.domElement);
 const device=renderer.backend.device,errors=[],adapterErrors=[];
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
 const capture=async()=>{const blob=await new Promise(r=>renderer.domElement.toBlob(r)),b=await createImageBitmap(blob),c=new OffscreenCanvas(b.width,b.height),ctx=c.getContext('2d');ctx.drawImage(b,0,0);b.close();return ctx.getImageData(0,0,c.width,c.height).data;};
 async function run(optimized){
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(55,16/9,.1,100);
  scene.background=new THREE.Color(0x15151a);
  const meshes=[];
  for(const [i,x] of [-14,-9,0,9,14,30].entries()){
   const g=new THREE.PlaneGeometry(5,7,64,64);g.deleteAttribute('normal');g.deleteAttribute('uv');
   const m=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:new THREE.Color().setHSL(i/6,.7,.5)}));
   m.position.set(x,0,-12);scene.add(m);meshes.push(m);
  }
  const fx=new WebGpuPostFxPipeline({renderer,scene,camera,options:{antialias:'taa',ao:false,bloom:false,temporalMeshlets:optimized}});
  const adapter=optimized?new GpuMeshlets(renderer,meshes,[],e=>adapterErrors.push(String(e)),{compactIndices:true}):null;
  const originals=meshes.map(m=>m.geometry),images=[],samples=[];
  const draw=async()=>{
   const projection=camera.projectionMatrix.clone();
   if(adapter){const guard=fx.getTemporalCullCamera(camera);check(guard,'NO_GUARD');adapter.render(guard,()=>fx.render(camera));}
   else fx.render(camera);
   await device.queue.onSubmittedWorkDone();
   check(projection.equals(camera.projectionMatrix)&&!camera.view?.enabled&&meshes.every((m,i)=>m.geometry===originals[i]),'AUTHOR_STATE_MUTATED');
  };
  try{
   camera.position.set(0,0,0);camera.lookAt(0,0,-12);
   for(let i=0;i<32;i++)await draw();
   for(const x of [0,.12,.24,-.12,0]){
    camera.position.x=x;camera.lookAt(x,0,-12);camera.updateMatrixWorld(true);
    await draw();images.push(await capture());samples.push(adapter?.diagnostics()??null);
   }
   if(adapter)check(samples.every(s=>s.activeBatches>0&&s.compactedBatches===6&&s.failures===0),'MESHLETS_INACTIVE');
   return {images,samples,triangles:meshes.reduce((n,m)=>n+m.geometry.index.count/3,0)};
  }finally{fx.dispose();adapter?.dispose();for(const m of meshes){m.geometry.dispose();m.material.dispose();}}
 }
 try{
  const native=await run(false),repeat=await run(false),optimized=await run(true),diffs=[],baseline=[];
  for(let j=0;j<native.images.length;j++){
   let max=0,changed=0,total=0,visible=0;
   for(let i=0;i<native.images[j].length;i++){const d=Math.abs(native.images[j][i]-optimized.images[j][i]);max=Math.max(max,d);total+=d;if(d>2)changed++;}
   for(let i=0;i<native.images[j].length;i+=4)if(Math.max(native.images[j][i],native.images[j][i+1],native.images[j][i+2])>70)visible++;
   check(visible>100,'NO_VISIBLE_PIXELS');
   let bmax=0,bchanged=0,bsum=0;for(let i=0;i<native.images[j].length;i++){const d=Math.abs(native.images[j][i]-repeat.images[j][i]);bmax=Math.max(bmax,d);bsum+=d;if(d>2)bchanged++;}baseline.push({max:bmax,changed:bchanged,mae:bsum/native.images[j].length});
   diffs.push({max,changed,visible,mae:total/native.images[j].length});
  }
  check(!errors.length&&!adapterErrors.length,'GPU_ERRORS '+errors.join(';')+adapterErrors.join(';'));
  return {info,experimental:true,exactEquivalent:diffs.every(d=>d.max===0),triangles:optimized.triangles,diffs,baseline,diagnostics:optimized.samples.at(-1),errors,adapterErrors};
 }finally{renderer.domElement.remove();await disposeOwnedRenderer(renderer);}
}
