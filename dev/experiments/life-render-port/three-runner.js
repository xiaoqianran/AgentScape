import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
const params=new URLSearchParams(location.search);
const scale=Number(params.get('scale')??'1');
const depthStrategy=params.get('depthStrategy')??'baseline';
if(!['baseline','near1','reverse','log'].includes(depthStrategy))throw Error('Unknown depth strategy');
const batching=params.get('batching')??'individual';
if(![1,10].includes(scale)||!['individual','global','tiled'].includes(batching))throw Error('Invalid benchmark mode');
const manifestUrl=scale===1?'/.tmp/life-render-port/scene.json':'/.tmp/life-render-stress/scene.json';
const m=await (await fetch(manifestUrl)).json();
if(m.coordinateSystem!=='gltf-rh-y-up-meters'||m.render.mode!=='unlit')throw Error('Invalid manifest');
const data=await (await fetch(new URL(m.scene.glb,new URL(manifestUrl,location.href)))).arrayBuffer();
const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
if(hash!==m.scene.sha256)throw Error('GLB hash mismatch');
const gltf=await new GLTFLoader().parseAsync(data,'');
const scene=new THREE.Scene(),root=gltf.scene;
let meshes=0,triangles=0;
const materials=new Map();
root.traverse(n=>{if(!n.isMesh)return;meshes++;triangles+=(n.geometry.index?.count??n.geometry.attributes.position.count)/3;
 const simple=mat=>{
  if(!materials.has(mat))materials.set(mat,new THREE.MeshBasicMaterial({color:mat.color??0xffffff,map:mat.map??null,side:mat.side,transparent:mat.transparent,opacity:mat.opacity,alphaTest:mat.alphaTest}));
  return materials.get(mat);
 };
 n.material=Array.isArray(n.material)?n.material.map(simple):simple(n.material);
});
if(meshes!==m.scene.meshes||triangles!==m.scene.triangles)throw Error('GLB geometry mismatch');
if(batching==='individual')scene.add(root);
else{
 root.updateMatrixWorld(true);
 const grouped=new Map(),worldPosition=new THREE.Vector3();
 root.traverse(mesh=>{
  if(!mesh.isMesh)return;
  if(Array.isArray(mesh.material)||mesh.material.transparent)throw Error('Unsupported instancing material: '+mesh.name);
  mesh.getWorldPosition(worldPosition);
  const cell=batching==='tiled'?Math.floor((worldPosition.x+130)/52)+':'+Math.floor((worldPosition.z+85)/34):'all';
  const key=mesh.geometry.uuid+':'+mesh.material.uuid+':'+cell;
  if(!grouped.has(key))grouped.set(key,{geometry:mesh.geometry,material:mesh.material,matrices:[]});
  grouped.get(key).matrices.push(mesh.matrixWorld.clone());
 });
 let count=0;
 for(const {geometry,material,matrices} of grouped.values()){
  const batch=new THREE.InstancedMesh(geometry,material,matrices.length);
  matrices.forEach((matrix,i)=>batch.setMatrixAt(i,matrix));
  batch.computeBoundingBox();batch.computeBoundingSphere();
  batch.instanceMatrix.needsUpdate=true;
  scene.add(batch);count+=matrices.length;
 }
 if(count!==meshes)throw Error('Instanced geometry count mismatch');
}
scene.background=new THREE.Color(m.render.clearColor);
const renderer=new THREE.WebGLRenderer({antialias:false,powerPreference:'high-performance',reversedDepthBuffer:depthStrategy==='reverse',logarithmicDepthBuffer:depthStrategy==='log'});
renderer.setPixelRatio(1);renderer.setSize(m.render.width,m.render.height);
renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.NoToneMapping;
document.body.appendChild(renderer.domElement);
const cam=new THREE.PerspectiveCamera(m.camera.fovY,m.render.width/m.render.height,depthStrategy==='near1'?1:m.camera.near,m.camera.far);
const gl=renderer.getContext(),ext=gl.getExtension('EXT_disjoint_timer_query_webgl2'),dbg=gl.getExtension('WEBGL_debug_renderer_info');
const gpu=dbg?gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL):'unavailable';
const v=new THREE.Vector3(),q=new THREE.Vector3();
function cameraAt(t){
 const keys=m.camera.keyframes;let i=0;while(i<keys.length-2&&keys[i+1].t<t)i++;
 const a=keys[i],b=keys[i+1],f=Math.max(0,Math.min(1,(t-a.t)/(b.t-a.t)));
 cam.position.fromArray(a.position).lerp(v.fromArray(b.position),f);
 q.fromArray(a.target).lerp(v.fromArray(b.target),f);cam.lookAt(q);
}
function stats(xs){if(!xs.length)return null;const s=[...xs].sort((a,b)=>a-b),pct=p=>s[Math.min(s.length-1,Math.ceil(p*s.length)-1)];
 return {n:s.length,p50:pct(.5),p95:pct(.95),p99:pct(.99),min:s[0],max:s.at(-1)};}
window.benchmark=async()=>{
 const intervals=[],cpu=[],gpuTimes=[],calls=[],tris=[],queries=[];
 const poll=()=>{
  if(!ext)return;
  if(gl.getParameter(ext.GPU_DISJOINT_EXT)){for(const query of queries.splice(0))gl.deleteQuery(query);return;}
  while(queries.length&&gl.getQueryParameter(queries[0],gl.QUERY_RESULT_AVAILABLE)){
    const query=queries.shift();gpuTimes.push(gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6);gl.deleteQuery(query);
  }
 };
 cameraAt(0);renderer.render(scene,cam);
 const firstPng=renderer.domElement.toDataURL('image/png');
 let begin,prev;
 const warm=m.benchmark.warmupSec*1000,duration=m.benchmark.measureSec*1000;
 await new Promise(resolve=>{
  function frame(ts){
   if(begin===undefined)begin=ts;
   const elapsed=ts-begin, measured=elapsed>=warm;
   if(elapsed>=warm+duration){resolve();return;}
   cameraAt(measured?(elapsed-warm)/1000:0);
   const query=measured&&ext&&queries.length<32?gl.createQuery():null;
   if(query)gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
   const start=performance.now();renderer.render(scene,cam);const submit=performance.now()-start;
   if(query){gl.endQuery(ext.TIME_ELAPSED_EXT);queries.push(query);}
   if(measured){if(prev!==undefined&&prev>=begin+warm)intervals.push(ts-prev);cpu.push(submit);calls.push(renderer.info.render.calls);tris.push(renderer.info.render.triangles);}
   prev=ts;poll();requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
 });
 for(let i=0;i<10&&queries.length;i++){await new Promise(r=>setTimeout(r,20));poll();}
 for(const query of queries)gl.deleteQuery(query);
 cameraAt(5);renderer.render(scene,cam);
 const closePng=renderer.domElement.toDataURL('image/png');
 return {sceneHash:hash,meshes,triangles,gpu,resolution:[m.render.width,m.render.height],mode:m.render.mode,batching,scale,render:'Three.js WebGL2',firstPng,closePng,frameIntervalsMs:stats(intervals),cpuSubmitMs:stats(cpu),gpuElapsedMs:stats(gpuTimes),visibleDrawCalls:stats(calls),visibleTriangles:stats(tris),notes:'RAF interval includes browser scheduling; GPU elapsed only from EXT_disjoint_timer_query_webgl2; no extrapolation to game simulation.'};
};
window.depthSurvey=()=>{
 const caps=renderer.capabilities;
 const receipt={sceneHash:hash,meshes,triangles,gpu,threeRevision:THREE.REVISION,depthStrategy,batching,resolution:[m.render.width,m.render.height],near:cam.near,far:cam.far,clipControl:!!gl.getExtension('EXT_clip_control'),reversed:!!caps.reversedDepthBuffer,logarithmic:!!caps.logarithmicDepthBuffer,depthBits:gl.getParameter(gl.DEPTH_BITS)};
 if(depthStrategy==='reverse'&&!receipt.reversed)return {...receipt,unsupported:true};
 if(depthStrategy==='log'&&!receipt.logarithmic)throw Error('Log depth unexpectedly disabled');
 const frames={};
 for(const {t} of m.camera.keyframes){
  cameraAt(t);renderer.render(scene,cam);
  frames[t]=renderer.domElement.toDataURL('image/png');
 }
 return {...receipt,frames};
};
window.ready=true;
