import * as THREE from 'three/webgpu';
import {createRenderer,disposeOwnedRenderer} from '../../../modules/rendering/createRenderer.js';
import {WebGpuPostFxPipeline} from '../../../modules/rendering/WebGpuPostFxPipeline.js';
const check=(v,m)=>{if(!v)throw Error(m);};
export async function runTemporalCheck(){
 const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
 renderer.setSize(640,360);document.body.appendChild(renderer.domElement);
 const device=renderer.backend.device,errors=[];
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,640/360,.1,100);
 scene.background=new THREE.Color(0x15151a);
 camera.position.set(0,2,7);camera.lookAt(0,0,0);
 const material=new THREE.MeshStandardMaterial({color:0xf44b17,emissive:0x331100,emissiveIntensity:2});
 const mesh=new THREE.Mesh(new THREE.TorusKnotGeometry(.8,.23,160,16),material);scene.add(mesh);
 const floor=new THREE.Mesh(new THREE.BoxGeometry(12,.2,12),new THREE.MeshStandardMaterial({color:0x777777}));
 floor.position.y=-1.2;scene.add(floor,new THREE.HemisphereLight(0xffffff,0x777777,2));
 const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(3,5,4);scene.add(light);
 let fx;
 const pixels=async()=>{const blob=await new Promise(r=>renderer.domElement.toBlob(r));const bitmap=await createImageBitmap(blob),c=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();return ctx.getImageData(0,0,c.width,c.height).data;};
 const measure=(a,b)=>{let sum=0,changed=0;for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);sum+=d;if(d)changed++;}return {mae:sum/a.length,changed};};
 const draw=async()=>{const projection=camera.projectionMatrix.clone();fx.render(camera);await device.queue.onSubmittedWorkDone();check(camera.projectionMatrix.equals(projection)&&!camera.view?.enabled,'AUTHORED_CAMERA_MUTATED');};
 try{
  fx=new WebGpuPostFxPipeline({renderer,scene,camera,options:{antialias:'taa',ao:true,bloom:true}});
  const start=performance.now();
  for(let i=0;i<16;i++)await draw();
  const first=await pixels(),before=fx.diagnostics(),memory=renderer.info.memory.total;
  let colored=0;for(let i=0;i<first.length;i+=4)if(first[i]>first[i+2]+25&&first[i]>70)colored++;
  check(colored>100,'NO_TEMPORAL_PIXELS');
  for(let i=0;i<16;i++)await draw();
  const second=await pixels(),stable=measure(first,second);
  check(renderer.info.memory.total===memory,'STEADY_RESOURCE_GROWTH');
  const warm=fx.diagnostics();
  check(warm.temporal.frames===32&&warm.temporal.resets===0,'UNEXPECTED_HISTORY_RESET '+JSON.stringify(warm));
  for(let i=0;i<12;i++){mesh.rotation.y+=.03;camera.position.x+=.025;camera.lookAt(0,0,0);await draw();}
  const motion=measure(second,await pixels());
  check(motion.changed>100,'MOTION_NOT_RENDERED');
  camera.position.set(0,2,-7);camera.lookAt(0,0,0);await draw();
  const cut=fx.diagnostics();check(cut.temporal.frames===1&&cut.temporal.resets===1,'CAMERA_CUT_NOT_RESET '+JSON.stringify(cut));
  renderer.setSize(800,450);camera.aspect=800/450;camera.updateProjectionMatrix();
  await draw();await draw();
  const resize=fx.diagnostics();check(resize.temporal.resets===2&&resize.temporal.frames===2,'RESIZE_HISTORY_NOT_RESET '+JSON.stringify(resize));
  fx.resetTemporalHistory();await draw();check(fx.diagnostics().temporal.frames===1,'EXPLICIT_RESET_FAILED');
  const beforeDispose={...renderer.info.memory};fx.dispose();fx=null;await device.queue.onSubmittedWorkDone();
  const afterDispose={...renderer.info.memory};
  check(!errors.length,'GPU_ERRORS '+errors.join(';'));
  return {info,before,warm,cut,resize,stable,motion,colored,steadyBytes:memory,beforeDispose,afterDispose,elapsedMs:performance.now()-start,errors};
 }finally{fx?.dispose();mesh.geometry.dispose();material.dispose();floor.geometry.dispose();floor.material.dispose();renderer.domElement.remove();await disposeOwnedRenderer(renderer);}
}

export async function runTemporalLifecycleCheck(){
 const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
 renderer.setSize(640,360);document.body.appendChild(renderer.domElement);
 const device=renderer.backend.device,errors=[],samples=[];
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,16/9,.1,100);
 scene.background=new THREE.Color(0x15151a);camera.position.set(0,2,7);camera.lookAt(0,0,0);
 const geometry=new THREE.SphereGeometry(1,64,32),material=new THREE.MeshStandardMaterial({color:0x996633});
 const mesh=new THREE.Mesh(geometry,material);scene.add(mesh,new THREE.HemisphereLight(0xffffff,0x777777,2));
 let fx;
 try{
   for(let cycle=0;cycle<20;cycle++){
     renderer.setSize(640,360);
     fx=new WebGpuPostFxPipeline({renderer,scene,camera,options:{antialias:'taa',ao:true,bloom:true}});
     for(let frame=0;frame<8;frame++){
       if(frame===4){renderer.setSize(800,450);camera.position.z*=-1;camera.lookAt(0,0,0);}
       mesh.rotation.y+=.05;
       fx.render(camera);await device.queue.onSubmittedWorkDone();
     }
     const before={...renderer.info.memory},temporal=fx.diagnostics().temporal;
     check(before.renderTargets>0&&temporal.resets===1,'LIFECYCLE_NOT_EXERCISED');
     fx.dispose();fx=null;await device.queue.onSubmittedWorkDone();
     const after={...renderer.info.memory};
     check(after.renderTargets===0,'TEMPORAL_TARGET_LEAK '+JSON.stringify({cycle,after}));
     if(samples.length){
       const baseline=samples[0].after;
       check(after.textures===baseline.textures&&after.texturesSize===baseline.texturesSize&&after.programs===baseline.programs&&after.total===baseline.total,
         'TEMPORAL_RESOURCE_GROWTH '+JSON.stringify({cycle,baseline,after}));
     }
     samples.push({cycle,before:{renderTargets:before.renderTargets,total:before.total},after:{renderTargets:after.renderTargets,textures:after.textures,texturesSize:after.texturesSize,programs:after.programs,total:after.total}});
   }
   check(!errors.length,'GPU_ERRORS '+errors.join(';'));
   return {info,cycles:samples.length,frames:samples.length*8,first:samples[0],last:samples.at(-1),errors};
 }finally{fx?.dispose();geometry.dispose();material.dispose();renderer.domElement.remove();await disposeOwnedRenderer(renderer);}
}
