import * as THREE from 'three';
import { attach } from '../../sdk/typescript/src/core.js';

// A single explicit example, not a second display SDK. One borrowed scene, no
// global listeners on THREE, streaming loop, network input endpoint or world replay.
const canvas=document.querySelector('canvas'), status=document.querySelector('output');
const scene=new THREE.Scene(), world=attach(scene), renderer=new THREE.WebGLRenderer({canvas,antialias:false});
const camera=new THREE.PerspectiveCamera(42,640/480,.05,30);
renderer.setSize(640,480,false);renderer.setClearColor(0x3b3640);
const screen=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.MeshBasicMaterial({toneMapped:false}));
screen.position.set(0,1,0);scene.add(screen);world.register(screen,{id:'bench-4-screen',type:'screen'});
const divider=new THREE.Mesh(new THREE.BoxGeometry(.95,2.6,.13),new THREE.MeshBasicMaterial({color:0x797180}));
divider.position.set(-.95,1.1,.93);scene.add(divider);world.register(divider,{id:'aisle-divider',type:'wall'});
// The bench frame, desk and floor belong to the host. All solid meshes
// participate in picking; the screen is not given a see-through click path.
function box(size,position,color){
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshBasicMaterial({color}));
  mesh.position.set(...position);scene.add(mesh);return mesh;
}
box([2.10,2.10,.08],[0,1,-.055],0x514857);
box([2.6,.12,.8],[0,-.12,.02],0x976e56);
box([7,.1,6],[0,-.72,.35],0xbbb1a6);
const atlas=document.createElement('canvas');atlas.width=640;atlas.height=640;
const ctx=atlas.getContext('2d'), texture=new THREE.CanvasTexture(atlas);
texture.colorSpace=THREE.SRGBColorSpace;texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter;
screen.material.map=texture;
const fit={x:32,y:91,w:576,h:324}, css={w:1280,h:720}, ray=new THREE.Raycaster();
let frame=null,pending=null,closed=false,clicking=false,clickSerial=0,controller=new AbortController();
function render(){renderer.render(scene,camera);}
function view(aisle){camera.position.set(aisle?-2.2:.5,1.15,3.35);camera.lookAt(0,1,0);render();}
document.querySelector('#aisle').onclick=()=>view(true);document.querySelector('#desk').onclick=()=>view(false);
function refresh(){
  if(closed)return Promise.reject(Error('closed'));
  return pending??=(async()=>{
    const r=await fetch('/frame.png',{cache:'no-store',signal:controller.signal});
    if(!r.ok)throw Error('Frame unavailable: '+r.status);
    const b=await createImageBitmap(await r.blob());
    try{
      if(closed)return;
      ctx.fillStyle='#282330';ctx.fillRect(0,0,640,640);ctx.drawImage(b,fit.x,fit.y,fit.w,fit.h);
      texture.needsUpdate=true;render();
      frame={layout:Number(r.headers.get('x-layout')),seq:Number(r.headers.get('x-frame'))};
      status.dataset.frame=String(frame.seq);
    }finally{b.close()}
  })().finally(()=>{pending=null});
}
function report(reason){status.value=reason;status.dataset.click=String(++clickSerial);}
canvas.addEventListener('click',async e=>{
  if(closed||!frame||clicking)return;
  const box=canvas.getBoundingClientRect();
  ray.setFromCamera({x:(e.clientX-box.left)/box.width*2-1,y:1-(e.clientY-box.top)/box.height*2},camera);
  const hit=ray.intersectObjects(scene.children,false)[0];
  if(hit?.object!==screen){report(hit?'occluded':'miss');return}
  const u=(hit.uv.x*640-fit.x)/fit.w, v=((1-hit.uv.y)*640-fit.y)/fit.h;
  if(u<0||u>=1||v<0||v>=1){report('outside-content');return}
  clicking=true;
  try{
    const ok=await window.stampFromScreen({x:Math.floor(u*css.w),y:Math.floor(v*css.h),layout:frame.layout});
    await refresh();report(ok?'stamped':'target-changed');
  }catch(error){report(String(error))}
  finally{clicking=false}
});
document.querySelector('#refresh').onclick=()=>refresh().catch(e=>report(String(e)));
function close(){
  if(closed)return;closed=true;controller.abort();world.dispose();texture.dispose();
  for(const o of scene.children){o.geometry.dispose();o.material.dispose()}renderer.dispose();
}
addEventListener('pagehide',close,{once:true});
// Read-only fixture geometry for independent test placement, not a way to
// dispatch input. Acceptance clicks use the browser mouse and actual mesh hit.
window.projectPanelPoint=(x,y)=>{
  const v=screen.localToWorld(new THREE.Vector3(x,y,0)).project(camera), b=canvas.getBoundingClientRect();
  return {x:b.left+(v.x+1)*b.width/2,y:b.top+(1-v.y)*b.height/2};
};
view(false);await refresh();status.value='ready';
