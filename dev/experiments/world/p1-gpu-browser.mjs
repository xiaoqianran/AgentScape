import * as THREE from 'three/webgpu';
import {createRenderer,disposeOwnedRenderer} from '../../../modules/rendering/createRenderer.js';
import {GpuMeshlets} from '../../../modules/rendering/GpuMeshlets.js';
import {openCodeProject} from '../../../application/native-scene/CodeProject.js';

const ensure=(v,m)=>{if(!v)throw Error(m);};
async function capture(renderer){
  const blob=await new Promise(resolve=>renderer.domElement.toBlob(resolve));
  ensure(blob,'CAPTURE_FAILED');
  const bitmap=await createImageBitmap(blob),canvas=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=canvas.getContext('2d');
  ctx.drawImage(bitmap,0,0);bitmap.close();return ctx.getImageData(0,0,canvas.width,canvas.height).data;
}
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
function compare(a,b){
  let max=0,changed=0;
  for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);max=Math.max(max,d);if(d>2)changed++;}
  return {max,changed};
}
export async function runProjectWebGpuCheck(){
  const container=document.createElement('div');document.body.appendChild(container);
  const project={schema:'agentscape.code-project',schemaVersion:1,id:'project_webgpu_test',name:'Shared WebGPU',resources:{},source:`
export async function createProject({THREE,container,rendering}){
  const scene=new THREE.Scene();scene.background=new THREE.Color(0x101820);
  const camera=new THREE.PerspectiveCamera(50,16/9,.1,100);
  camera.position.set(4,3,6);camera.lookAt(0,0,0);
  const {renderer,info}=await rendering.createRenderer({mode:'webgpu',antialias:false});
  renderer.setSize(640,360);container.appendChild(renderer.domElement);
  const floor=new THREE.Mesh(new THREE.BoxGeometry(6,.2,6),new THREE.MeshStandardMaterial({color:0x808080}));
  floor.position.y=-.8;scene.add(floor);
  const object=new THREE.Mesh(new THREE.SphereGeometry(.9,48,24),new THREE.MeshStandardMaterial({color:0xff4422,emissive:0x661100,emissiveIntensity:3}));
  scene.add(object,new THREE.HemisphereLight(0xffffff,0x667788,2));
  const light=new THREE.DirectionalLight(0xffeecc,3);light.position.set(3,7,4);scene.add(light);
  const fx=await rendering.createPostFx({renderer,scene,camera,options:{ao:true,bloom:true,antialias:'smaa'}});
  return {scene,camera,renderer,render(){if(!fx.render(camera))renderer.render(scene,camera);},
    setup({scene:api}){api.registerEntity({id:'sphere',object,read:()=>({backend:info.backend,effects:fx.diagnostics().effects})});},
    dispose(){for(const mesh of [floor,object]){mesh.geometry.dispose();mesh.material.dispose();}}};
}`};
  let session=null;
  try{
    session=await openCodeProject({project,container,authorized:true,autoStart:false});
    const canvas=container.querySelector('canvas');
    ensure(canvas,'PROJECT_CANVAS_MISSING');
    // Native host returns its renderer via session.renderer or scene.native;
    // the browser canvas is the definitive visual check.
    for(let i=0;i<3;i++){session.renderCurrent();await new Promise(r=>requestAnimationFrame(r));}
    const state=session.scene.inspect('sphere').state;
    ensure(state.backend==='webgpu'&&state.effects.includes('gtao')&&state.effects.includes('bloom')&&state.effects.includes('smaa'),'SHARED_EFFECTS_NOT_ACTIVE');
    const blob=await new Promise(resolve=>canvas.toBlob(resolve)),bitmap=await createImageBitmap(blob);
    const target=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=target.getContext('2d');
    ctx.drawImage(bitmap,0,0);bitmap.close();const data=ctx.getImageData(0,0,target.width,target.height).data;
    let colored=0;for(let i=0;i<data.length;i+=4)if(data[i]>data[i+2]+25&&data[i]>70)colored++;
    ensure(colored>100,'NO_PROJECT_PIXELS');
    session.close();session=null;
    ensure(!container.querySelector('canvas'),'PROJECT_CANVAS_NOT_RELEASED');
    return {state,coloredPixels:colored,width:target.width,height:target.height};
  }finally{session?.close();container.remove();}
}

export async function runMillionTriangleCheck({segments=256,samples=8}={}){
  const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
  renderer.setSize(960,540);document.body.appendChild(renderer.domElement);
  const device=renderer.backend.device,errors=[];
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,960/540,.1,200);
  scene.background=new THREE.Color(0x101010);
  const meshes=[];
  // Eight independently owned dense static patches, 131072 triangles each.
  for(let i=0;i<8;i++){
    const geometry=new THREE.PlaneGeometry(30,18,segments,segments);
    geometry.deleteAttribute('normal');geometry.deleteAttribute('uv');
    const material=new THREE.MeshBasicMaterial({color:new THREE.Color().setHSL(i/8,.6,.45)});
    const mesh=new THREE.Mesh(geometry,material);mesh.position.set((i%4-1.5)*25,Math.floor(i/4)*13-6,-22-i*.05);
    scene.add(mesh);meshes.push(mesh);
  }
  const errorsFromAdapter=[];
  let adapter=null;
  try{
    adapter=new GpuMeshlets(renderer,meshes,[],error=>errorsFromAdapter.push(String(error)),{compactIndices:true});
    ensure(adapter.batches.length===meshes.length,'MILLION_ADMISSION '+JSON.stringify(adapter.diagnostics()));
    const draw=async(opt)=>{
      if(opt)adapter.render(camera,()=>renderer.render(scene,camera));else renderer.render(scene,camera);
      await device.queue.onSubmittedWorkDone();
    };
    const poses=[],timing={native:[],optimized:[]};
    for(const x of [0,22,-22]){
      camera.position.set(x,0,0);camera.lookAt(x,0,-22);camera.updateMatrixWorld(true);
      await draw(false);await draw(false);const native=await capture(renderer);
      await draw(true);await draw(true);const optimized=await capture(renderer),difference=compare(native,optimized);
      ensure(difference.changed===0,'MILLION_PIXEL_MISMATCH '+JSON.stringify(difference));
      let visibleIndices=0;
      for(const b of adapter.batches){
        ensure(b.compaction,'COMPACTION_UNAVAILABLE');
        const command=new Uint32Array(await renderer.getArrayBufferAsync(b.compaction.indirect));visibleIndices+=command[0];
      }
      poses.push({x,difference,visibleTriangles:visibleIndices/3});
    }
    for(let i=-2;i<samples;i++){
      camera.position.x=i%2?10:0;camera.lookAt(camera.position.x,0,-22);
      for(const mode of i%2===0?['native','optimized']:['optimized','native']){
        const started=performance.now();await draw(mode==='optimized');if(i>=0)timing[mode].push(performance.now()-started);
      }
    }
    ensure(!errors.length&&!errorsFromAdapter.length,'MILLION_GPU_ERRORS '+JSON.stringify({errors,errorsFromAdapter}));
    const diagnostics=adapter.diagnostics(),triangles=meshes.reduce((n,m)=>n+m.geometry.index.count/3,0);
    adapter.dispose();adapter=null;
    return {backend:info,triangles,poses,diagnostics,timingMs:{native:median(timing.native),optimized:median(timing.optimized)},samples,errors,errorsFromAdapter};
  }finally{
    adapter?.dispose();for(const mesh of meshes){mesh.geometry.dispose();mesh.material.dispose();}
    renderer.domElement.remove();await disposeOwnedRenderer(renderer);
  }
}

export async function runTenMillionTriangleCheck(){
  const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
  renderer.setSize(960,540);document.body.appendChild(renderer.domElement);
  const device=renderer.backend.device,errors=[],adapterErrors=[];
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,960/540,.1,100);
  scene.background=new THREE.Color(0x101010);
  const meshes=[],base=new THREE.PlaneGeometry(30,18,256,256);
  base.deleteAttribute('normal');base.deleteAttribute('uv');
  for(let region=0;region<10;region++)for(let i=0;i<8;i++){
    const geometry=base.clone(),material=new THREE.MeshBasicMaterial({color:new THREE.Color().setHSL(i/8,.6,.45)});
    const mesh=new THREE.Mesh(geometry,material);
    mesh.position.set(region*200+(i%4-1.5)*25,Math.floor(i/4)*13-6,-22-i*.05);
    mesh.name='region-'+region+'-'+i;scene.add(mesh);meshes.push(mesh);
  }
  base.dispose();
  const adapter=new GpuMeshlets(renderer,[],[],error=>adapterErrors.push(String(error)),{compactIndices:true});
  try{
    const poses=[],timing={native:[],optimized:[]};
    const draw=async optimized=>{
      if(optimized)adapter.render(camera,()=>renderer.render(scene,camera));else renderer.render(scene,camera);
      await device.queue.onSubmittedWorkDone();
    };
    for(const x of [0,800,1800,0]){
      camera.position.set(x,0,0);camera.lookAt(x,0,-22);camera.updateMatrixWorld(true);
      await draw(false);await draw(false);const native=await capture(renderer);
      // Explicit bounded admissions; while pages warm native rendering fills gaps.
      for(let i=0;i<5;i++){
        const diagnostic=adapter.updateResidency(camera,meshes,{maxBatches:8,maxAdmissions:2});
        ensure(diagnostic.extraBytes<=diagnostic.maxExtraBytes,'RESIDENCY_BUDGET');
        ensure(diagnostic.residency.lastAdmissions<=2,'ADMISSION_RATE');
        await draw(true);
        if(i===0){
          const first=compare(native,await capture(renderer));
          ensure(first.changed===0,'WARMUP_COVERAGE_LOST '+JSON.stringify(first));
        }
      }
      const optimized=await capture(renderer),difference=compare(native,optimized),diag=adapter.diagnostics();
      ensure(difference.changed===0,'TEN_MILLION_PIXEL_MISMATCH '+JSON.stringify(difference));
      ensure(diag.batches>0&&diag.compactedBatches===diag.batches&&diag.residency.visible===diag.batches,'RESIDENCY_NOT_READY '+JSON.stringify(diag));
      ensure(adapter.batches.every(b=>b.source.name.startsWith('region-'+Math.round(x/200)+'-')),'WRONG_REGION');
      for(let j=0;j<6;j++)for(const mode of j%2?['optimized','native']:['native','optimized']){
        const start=performance.now();await draw(mode==='optimized');timing[mode].push(performance.now()-start);
      }
      poses.push({x,difference,batches:diag.batches,visibleCandidates:diag.residency.visible,extraBytes:diag.extraBytes,
        admissions:diag.residency.admissions,evictions:diag.residency.evictions});
    }
    const count=meshes.reduce((n,m)=>n+m.geometry.index.count/3,0),diagnostics=adapter.diagnostics();
    ensure(!errors.length&&!adapterErrors.length,'GPU_ERRORS');
    adapter.dispose();
    ensure(adapter.reservedBytes===0,'MESHLET_RESERVATION_LEAK');
    return {backend:info,triangles:count,meshes:meshes.length,poses,diagnostics,timingMs:{native:median(timing.native),optimized:median(timing.optimized)},errors,adapterErrors};
  }finally{adapter.dispose();for(const mesh of meshes){mesh.geometry.dispose();mesh.material.dispose();}
    renderer.domElement.remove();await disposeOwnedRenderer(renderer);}
}
