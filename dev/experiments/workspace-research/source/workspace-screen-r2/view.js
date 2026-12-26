import * as T from 'three';
import {createDisplay} from '../../sdk/extras/display.js';

// Only an evidence fixture. Only same-origin, known synthetic 1280x720 sources.
const W=640,H=360, canvas=document.querySelector('canvas');
const webGPU=new URL(location.href).searchParams.has('webgpu');
const renderer=webGPU?new (await import('three/webgpu')).WebGPURenderer({canvas,antialias:false}):new T.WebGLRenderer({canvas,antialias:false,preserveDrawingBuffer:true});
if(webGPU){await renderer.init();if(!renderer.backend?.isWebGPUBackend)throw Error('native WebGPU unavailable');}
renderer.setSize(W,H,false);renderer.setClearColor(0x37293c);
const gl=webGPU?null:renderer.getContext(), ext=gl?.getExtension('WEBGL_debug_renderer_info');
const device=webGPU?renderer.backend.device:null, adapter=device?.adapterInfo;
const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,.5625,-.5625,.1,5);
camera.position.z=2;
// Identical background geometry for the zero-panel control and populated scene.
const bgGeo=new T.BoxGeometry(.14,.09,.04),bgMat=new T.MeshBasicMaterial({color:0x796354});
for(let i=0;i<24;i++){const m=new T.Mesh(bgGeo,bgMat);m.position.set(-.9+(i%8)*.25,-.36+Math.floor(i/8)*.36,-.2);scene.add(m);}
const plane=new T.PlaneGeometry(2,1.125), original=new T.MeshBasicMaterial();
const pool=new Map(), screens=[], costs=[];let nDecode=0,nUpload=0,lastClick,err;
let renderCalls=0;const render=()=>{renderCalls++;renderer.render(scene,camera);};
function source(id,codec){
  const key=id+':'+codec;
  if(pool.has(key))return pool.get(key);
  const c=document.createElement('canvas');c.width=1280;c.height=720;
  const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;t.generateMipmaps=false;t.minFilter=T.LinearFilter;
  t.onUpdate=()=>nUpload++;
  let refs=0,pending,rev=-1,layout=-1;
  function pull(){
    return pending??=(async()=>{
      const start=performance.now();const res=await fetch('frame/'+id+'/'+codec,{cache:'no-store',headers:{'X-Seen':String(rev)}});
      if(res.status===204)return;if(!res.ok)throw Error('frame '+res.status);
      const blob=await res.blob();if(blob.size>8000000)throw Error('oversize');
      if(codec==='png'){
        const h=new DataView(await blob.slice(0,24).arrayBuffer());
        if(h.byteLength!==24||h.getUint32(0)!==0x89504e47||h.getUint32(4)!==0x0d0a1a0a||h.getUint32(8)!==13||h.getUint32(12)!==0x49484452||h.getUint32(16)!==1280||h.getUint32(20)!==720)throw Error('fixture PNG header mismatch');
      }else if(blob.type!=='image/jpeg')throw Error('not fixture JPEG');
      const received=performance.now();const b=await createImageBitmap(blob);const decoded=performance.now();try{
        if(b.width!==1280||b.height!==720)throw Error('unexpected fixture dimensions');
        c.getContext('2d').drawImage(b,0,0);nDecode++;rev=Number(res.headers.get('X-Rev'));
        layout=Number(res.headers.get('X-Layout'));t.needsUpdate=true; const timing=performance.getEntriesByName(res.url).at(-1);costs.push({codec,fetchMs:received-start,decodeMs:decoded-received,networkBodyMs:timing?timing.responseEnd-timing.responseStart:null});
      }finally{b.close();}
    })().finally(()=>{pending=null});
  }
  const v={pull,canvas:c,open:async()=>{
    await pull();refs++;return {texture:t,width:1280,height:720,refresh:pull,
      click:async({x,y})=>{const r=await fetch('click/'+id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({x,y,layout})});if(!r.ok)throw Error('target changed '+r.status);},
      dispose(){if(--refs===0){t.dispose();pool.delete(key);}}
    };
  }};pool.set(key,v);return v;
}
async function clear(){for(const {d,m} of screens){d.dispose();if(m.material!==original)throw Error('borrowed material not restored');scene.remove(m);}screens.length=0;render();}
async function set(n,k,codec){
  await clear();const cols=Math.ceil(Math.sqrt(n)), rows=Math.ceil(n/cols);
  // Visible identical panels in a grid; 0 displays uses the identical renderer/camera.
  await Promise.all(Array.from({length:n},async(_,i)=>{
    const m=new T.Mesh(plane,original);m.scale.set(1/cols,1/rows,1);
    m.position.set(-1+(i%cols+.5)*2/cols,.5625-(Math.floor(i/cols)+.5)*1.125/rows,0);
    scene.add(m);const d=createDisplay(m);screens[i]={m,d};await d.connect(source(i%k,codec));
  }));render();
}
const pullAll=()=>Promise.all(screens.map(s=>s.d.refresh()));
async function refresh(){await pullAll();render();}
const ray=new T.Raycaster();
canvas.onclick=async e=>{try{
  const b=canvas.getBoundingClientRect();ray.setFromCamera({x:(e.clientX-b.left)/b.width*2-1,y:1-(e.clientY-b.top)/b.height*2},camera);
  const h=ray.intersectObjects(screens.map(s=>s.m))[0];if(h){await screens.find(s=>s.m===h.object).d.click(h.uv);await refresh();lastClick++;}
}catch(e){err=String(e);}};
lastClick=0;
function info(){return {renderer:webGPU?{backend:'WebGPU',vendor:adapter?.vendor,architecture:adapter?.architecture,description:adapter?.description,device:adapter?.device}:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),
 textures:renderer.info.memory.textures,sources:pool.size,decodes:nDecode,uploads:nUpload,clicks:lastClick,err};}
function roi(){
 const c=pool.values().next().value.canvas;return Array.from(c.getContext('2d').getImageData(48,48,200,32).data);
}
let stop=false;
async function sampleFrames(n,pullEvery,minPullMs=0){
 stop=false;let lastPull=-Infinity;
 let before, inFlight=null;const gaps=[],submit=[],pending=[],initialDraws=renderCalls;
 for(let i=0;i<n+6&&!stop;i++){
   const now=await new Promise(requestAnimationFrame);
   if(i>=6)gaps.push(now-before);before=now;
   if(pullEvery&&i%pullEvery===0&&!inFlight&&now-lastPull>=minPullMs){
     lastPull=now;
     const t=performance.now();inFlight=pullAll().then(()=>pending.push(performance.now()-t)).finally(()=>{inFlight=null});
   }
   const start=performance.now();render();if(device)await device.queue.onSubmittedWorkDone();else gl.finish();if(i>=6)submit.push(performance.now()-start);
 }
 await inFlight;const draws=renderCalls-initialDraws;if(!stop&&draws!==n+6)throw Error('Unexpected extra draw: '+draws);return {gaps,submit,pulls:pending,draws};
}
window.r2={set,clear,refresh,info,roi,sampleFrames,costs:()=>costs,stop:()=>{stop=true}};
