import {RenderPipeline} from 'three/webgpu';
import {vec3,vec4} from 'three/tsl';
import * as THREE from 'three';

const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
function metric(a,b,channels=3,width){
 assert(a.length===b.length,'MOTION_IMAGE_SIZE');
 let total=0,max=0,over1=0,edgeTotal=0,edges=0,min=255,hi=0;
 for(let i=0;i<a.length;i++){
  const d=Math.abs(a[i]-b[i]);total+=d;max=Math.max(max,d);if(d>1)over1++;
  min=Math.min(min,a[i]);hi=Math.max(hi,a[i]);
  if(channels===1&&i%width>0&&i%width<width-1&&i>=width&&i<a.length-width&&
   Math.max(Math.abs(a[i]-a[i-1]),Math.abs(a[i]-a[i+1]),Math.abs(a[i]-a[i-width]),Math.abs(a[i]-a[i+width]))>20){edges++;edgeTotal+=d;}
 }
 return {mae:total/a.length,max,over1:over1/a.length,range:[min,hi],...(channels===1?{edges,edgeMae:edgeTotal/Math.max(1,edges)}:{})};
}
const channels=(rgba,n)=>{
 const pixels=rgba.length/4,result=new Uint8Array(pixels*n);
 for(let i=0;i<pixels;i++)for(let c=0;c<n;c++)result[i*n+c]=rgba[i*4+c];
 return result;
};
export async function verifyPostFxMotion({r,renderer,queue,switchTo,frame,width,height}){
 const root=new THREE.Group(),mat=new THREE.MeshStandardMaterial({color:0xd9d9d9,roughness:.85});
 const add=(x,y,z,w,h,d)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);return mesh;};
 add(0,-.1,0,12,.3,12);add(-1,1,-1,2,2,2);add(0,1.4,-2.2,5,2.8,.16);
 for(let i=0;i<7;i++)add(-2.5+i*.28,.18+i*.07,1.8,.2,.36+i*.14,.4);
 const thin=add(1.4,.9,0,.06,1.8,2.7);add(2.4,.5,-1.6,1,1,1);add(2.4,1.08,-1.6,1.3,.16,1.3);
 r.scene.add(root);
 const target=new THREE.RenderTarget(width,height,{depthBuffer:false});
 const captures=[],reports=[],path=Array.from({length:8},(_,i)=>({x:4-i*.85,z:6-i*.22,thin:1.4-i*.24}));
 const setPose=pose=>{r.camera.position.set(pose.x,2.8,pose.z);r.controls.target.set(0,.8,-.4);r.controls.update();thin.position.x=pose.thin;thin.updateMatrixWorld(true);};
 async function read(display){
  const old=renderer.backend.trackTimestamp;renderer.backend.trackTimestamp=false;
  try{
   renderer.setRenderTarget(target);display();renderer.setRenderTarget(null);
   const img=await renderer.readRenderTargetPixelsAsync(target,0,0,width,height);
   await queue.onSubmittedWorkDone();
   assert(img.length===width*height*4,'MOTION_READBACK_SIZE');
   const d=r.diagnostics();assert(d.health==='ready'&&!d.postfxFailure,'MOTION_GPU_INVALID '+JSON.stringify(d.lastError));
   return img;
  }finally{renderer.setRenderTarget(null);renderer.backend.trackTimestamp=old;}
 }
 try{
  for(const pass of ['A','B','A-repeat']){
   setPose(path[0]);await switchTo(pass==='B'?'B':'A');for(let i=0;i<6;i++)await frame();
   const graph=r.postFx.pipeline,ao=r.postFx.aoNode;
   const display=new RenderPipeline(renderer);display.outputColorTransform=false;display.outputNode=vec4(vec3(r.postFx.aoVisibility),1);
   try{
    for(let i=0;i<path.length;i++){
     setPose(path[i]);await frame();
     assert(graph===r.postFx.pipeline&&ao===r.postFx.aoNode,'MOTION_GRAPH_REBUILT');
     const rgb=channels(await read(()=>r.postFx.render(r.camera)),3),visibility=channels(await read(()=>display.render()),1);
     if(pass==='A'){captures.push({rgb,visibility});continue;}
     const base=captures[i],result={pass,frame:i,pose:path[i],rgb:metric(base.rgb,rgb,3,width),ao:metric(base.visibility,visibility,1,width)};
     assert(result.ao.range[1]-result.ao.range[0]>20&&result.ao.edges>0,'AO_CONTRAST_MISSING');
     reports.push(result);await window.hillclimbImage({motion:result});
     if(pass==='A-repeat'){captures[i]=null;}
    }
   }finally{display.dispose();}
  }
  return {frames:path.length,reports,quality:reports.every(x=>x.pass==='A-repeat'?x.rgb.max===0&&x.ao.max===0:x.rgb.max<=1&&x.ao.max<=1)};
 }finally{target.dispose();r.scene.remove(root);root.traverse(o=>o.geometry?.dispose());mat.dispose();}
}
