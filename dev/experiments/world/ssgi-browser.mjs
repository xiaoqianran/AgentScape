import * as THREE from 'three/webgpu';
import {createRenderer,disposeOwnedRenderer} from '../../../modules/rendering/createRenderer.js';
import {WebGpuPostFxPipeline} from '../../../modules/rendering/WebGpuPostFxPipeline.js';
const check=(v,m)=>{if(!v)throw Error(m);};
export async function runSsgiCheck(){
 const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
 renderer.setSize(640,360);document.body.appendChild(renderer.domElement);
 const device=renderer.backend.device,errors=[];
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(48,16/9,.1,80);
 scene.background=new THREE.Color(0x111111);
 camera.position.set(4,3.5,6);camera.lookAt(0,.3,0);
 const mat=new THREE.MeshStandardMaterial({color:0xaaaaaa,roughness:1});
 const floor=new THREE.Mesh(new THREE.BoxGeometry(8,.2,8),mat);floor.position.y=-.1;
 const wall=new THREE.Mesh(new THREE.BoxGeometry(.15,2.8,5),mat);wall.position.set(-1.5,1.4,0);
 const emitter=new THREE.Mesh(new THREE.BoxGeometry(.9,1.25,1.5),new THREE.MeshStandardMaterial({color:0xff1100,emissive:0xff1100,emissiveIntensity:4}));
 emitter.position.set(-.75,.65,0);scene.add(floor,wall,emitter,new THREE.HemisphereLight(0xffffff,0x777777,.25));
 const capture=async()=>{const blob=await new Promise(r=>renderer.domElement.toBlob(r)),bitmap=await createImageBitmap(blob),c=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();return ctx.getImageData(0,0,c.width,c.height).data;};
 let fx;
 const draw=async(n)=>{const times=[];for(let i=0;i<n;i++){const t=performance.now();fx.render(camera);await device.queue.onSubmittedWorkDone();times.push(performance.now()-t);}return times.slice(4).sort((a,b)=>a-b)[Math.floor((times.length-4)/2)]};
 try{
   check(renderer.hasFeature('rg11b10ufloat-renderable'),'SSGI_FEATURE_UNAVAILABLE');
   fx=new WebGpuPostFxPipeline({renderer,scene,camera,options:{gi:{intensity:0,radius:3,sliceCount:2,stepCount:8},ao:false,bloom:false}});
   const baseMs=await draw(32),before=await capture();
   check(fx.diagnostics().ssgi.status==='active','SSGI_INACTIVE');
   fx.giNode.giIntensity.value=6;fx.resetTemporalHistory();const giMs=await draw(48),after=await capture();
   let redLift=0,affected=0,neutralPixels=0;
   for(let i=0;i<before.length;i+=4){
     if(before[i]>25&&before[i]<220&&Math.abs(before[i]-before[i+1])<8&&Math.abs(before[i+1]-before[i+2])<8){
       neutralPixels++;const delta=(after[i]-after[i+1])-(before[i]-before[i+1]);
       if(delta>4){affected++;redLift+=delta;}
     }
   }
   check(affected>300&&neutralPixels>1000,'NO_COLOR_BOUNCE '+JSON.stringify({affected,neutralPixels,redLift}));
   const diagnostics=fx.diagnostics();fx.dispose();fx=null;await device.queue.onSubmittedWorkDone();
   const disposed={...renderer.info.memory};
   check(disposed.renderTargets===0,'SSGI_TARGET_LEAK '+JSON.stringify(disposed));
   fx=new WebGpuPostFxPipeline({renderer,scene,camera,options:{gi:{intensity:4},bloom:true,ao:true}});
   await draw(12);const combined=fx.diagnostics();check(combined.effects.includes('bloom')&&combined.effects.includes('ssgi')&&!combined.effects.includes('gtao'),'COMPOSITE_EFFECTS');
   fx.dispose();fx=null;await device.queue.onSubmittedWorkDone();
   const combinedDisposed={...renderer.info.memory};check(combinedDisposed.renderTargets===0,'SSGI_BLOOM_TARGET_LEAK '+JSON.stringify(combinedDisposed));
   check(!errors.length,'GPU_ERRORS '+errors.join(';'));
   return {info,neutralPixels,affected,meanRedLift:redLift/affected,baseMs,giMs,diagnostics,combined,disposed,combinedDisposed,errors};
 }finally{fx?.dispose();scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});renderer.domElement.remove();await disposeOwnedRenderer(renderer);}
}
