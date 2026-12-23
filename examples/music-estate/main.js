import * as THREE from 'three';
import {createRenderer,disposeOwnedRenderer} from '../../modules/rendering/createRenderer.js';
import {RendererProbe} from '../../modules/rendering/RendererProbe.js';
import {assets,openEstate,route} from './world.js';

const view=document.querySelector('#view'), button=document.querySelector('#run'), output=document.querySelector('#report');
const query=new URLSearchParams(location.search);
const width=1920,height=1080,intervals=24;
const frame=()=>new Promise(requestAnimationFrame);
const number=n=>Number(n.toFixed(3));
const range=values=>[Math.min(...values),Math.max(...values)];
function summary(values){
  const sorted=[...values].sort((a,b)=>a-b);
  const order=p=>sorted.length?number(sorted[Math.ceil(p*sorted.length)-1]):null;
  return {samples:sorted.length,p50:order(.5),p95:order(.95),max:order(1)};
}
function hardware(renderer,backend) {
  if(backend==='webgpu'){
    const a=renderer.backend.device.adapterInfo;
    return a?{vendor:a.vendor,architecture:a.architecture,device:a.device,
      description:a.description,fallback:a.isFallbackAdapter??null}:null;
  }
  const gl=renderer.backend.gl,debug=gl.getExtension('WEBGL_debug_renderer_info');
  return debug?{vendor:gl.getParameter(debug.UNMASKED_VENDOR_WEBGL),description:gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)}:null;
}
function drawCounts(renderer){
  const render=renderer.info.render;
  return {calls:render.drawCalls??render.calls??null,triangles:render.triangles??null};
}
const counters=renderer=>({
  geometries:renderer.info.memory?.geometries??null,textures:renderer.info.memory?.textures??null
});
const stop=message=>{throw Error(message);};

async function measure(mode,residency) {
  const started=performance.now();
  const canvas=document.createElement('canvas');view.replaceChildren(canvas);
  const {renderer,info}=await createRenderer({mode,canvas,antialias:false,trackTimestamp:true});
  const probe=new RendererProbe(renderer,{requestedMode:mode,timingIntervalMs:250});
  try{
    renderer.setPixelRatio(1);renderer.setSize(width,height,false);
    const adapter=hardware(renderer,info.backend);
    const queue=(info.backend==='webgpu')?renderer.backend.device.queue:null;
    const synchronize=async()=>{
      if(queue)await queue.onSubmittedWorkDone();
      else renderer.backend.gl.finish();
    };
    if(document.visibilityState!=='visible')stop('Visible page required for requestAnimationFrame measurement');
    const result={backend:info.backend,adapter,residency,resolution:[canvas.width,canvas.height],
      rendererInitMs:number(performance.now()-started),runs:[]};
    const camera=new THREE.PerspectiveCamera(49,width/height,.1,190);
    const eye=new THREE.Vector3(),target=new THREE.Vector3(),nextEye=new THREE.Vector3(),nextTarget=new THREE.Vector3();
    // Same renderer for two complete open/route/close cycles: page teardown
    // cannot hide a resource count that grows on every world reopen.
    const rendererBefore=counters(renderer);
    for(let run=0;run<2;run++){
      probe.resetMeasurements();
      const scene=new THREE.Scene(),opened=performance.now();
      const estate=await openEstate(scene,residency);
      const assetsReadyMs=number(performance.now()-opened);
      let closed;
      try{
        camera.position.fromArray(route[0].position);camera.lookAt(...route[0].target);
        const initial=estate.update(camera.position);
        renderer.render(scene,camera);await synchronize();
        const firstDrawMs=number(performance.now()-opened);
        let completeFirstFrame=firstDrawMs;
        if(residency!=='all') {
          let before=initial,ready=false;
          for(let i=0;i<10;i++){
            await frame();
            const current=estate.update(camera.position);
            renderer.render(scene,camera);await synchronize();
            if(current.resident===before.resident){ready=true;break;}
            before=current;
          }
          if(!ready)stop('First visual cell set did not settle');
          completeFirstFrame=number(performance.now()-opened);
        }
        const metrics={farCells:[],farParents:[],interval:[],submit:[],streamUpdate:[],calls:[],triangles:[],resident:[],activeProps:[]};
        const nearestCells=new Set();
        let last=await frame();
        for(let i=0;i<route.length-1;i++){
          const a=route[i],b=route[i+1];
          eye.fromArray(a.position);target.fromArray(a.target);
          nextEye.fromArray(b.position);nextTarget.fromArray(b.target);
          for(let j=1;j<=intervals;j++){
            const wall=await frame();
            camera.position.copy(eye).lerp(nextEye,j/intervals);
            camera.lookAt(target.clone().lerp(nextTarget,j/intervals));
            const cpu=performance.now(), s=estate.update(camera.position), afterUpdate=performance.now();
            const near=estate.near(camera.position);
            if(!near.attached)stop('Missing nearest visual cell '+near.id);
            nearestCells.add(near.id);
            const drawStart=performance.now();renderer.render(scene,camera);
            const submitted=performance.now();
            probe.afterRender(wall,submitted-drawStart);
            const counts=drawCounts(renderer);
            if(!s.resident||s.activeProps<=0||s.errors||s.disposeErrors||!(counts.calls>0)||!(counts.triangles>0))
              stop('Invalid draw or stream sample '+JSON.stringify({s,counts}));
            metrics.interval.push(wall-last);metrics.streamUpdate.push(afterUpdate-cpu);
            metrics.submit.push(submitted-drawStart);
            metrics.calls.push(counts.calls);metrics.triangles.push(counts.triangles);
            metrics.resident.push(s.resident);
            if(s.far){metrics.farCells.push(s.far.activeFarCells);metrics.farParents.push(s.far.visibleParents);}metrics.activeProps.push(s.activeProps);
            last=wall;
          }
        }
        await synchronize();
        await probe.timingPromise;
        const diagnostic=probe.snapshot();
        if(diagnostic.health!=='ready')stop('Renderer error '+JSON.stringify(diagnostic.lastError));
        const end=estate.read(),nativeBeforeClose=counters(renderer);
        if(residency==='stream'&&(!(end.released>0)||Math.max(...metrics.resident)>20))stop('Stream residency contract violated');
        if(residency==='all'&&(end.released!==0||end.resident!==estate.authored.chunks))stop('All-resident control did not hold all chunks');
        closed=estate.close();
        if(closed.resident||closed.activeProps||closed.pending||closed.reservedInstanceBytes||closed.disposeErrors||closed.far?.activeFarCells||
          closed.loaded!==closed.released||scene.children.length)stop('World resource release incomplete');
        scene.fog=null;scene.background=null;
        // Allow renderer bookkeeping and pending draws to settle before counters.
        renderer.render(scene,camera);await synchronize();
        result.runs.push({assets:estate.assets,authored:estate.authored,assetsReadyMs,firstDrawMs,settledFirstDrawMs:completeFirstFrame,
          frameIntervalMs:summary(metrics.interval),cpuRenderSubmitMs:summary(metrics.submit),
          visualStreamUpdateMs:summary(metrics.streamUpdate),drawCalls:range(metrics.calls),triangles:range(metrics.triangles),
          closestCellCoverage:{frames:metrics.interval.length,distinctIds:[...nearestCells]},
          farCells:metrics.farCells.length?range(metrics.farCells):null,farParents:metrics.farParents.length?range(metrics.farParents):null,
          residentChunks:range(metrics.resident),residentGlbInstances:range(metrics.activeProps),end,closed,
          rendererBefore,nativeBeforeClose,nativeAfterClose:counters(renderer),
          trackedMemoryBeforeClose:diagnostic.trackedMemory,trackedMemoryAfterClose:probe.snapshot().trackedMemory,
          gpuRenderMs:diagnostic.gpuRenderMs,gpuTimingState:diagnostic.gpuTimingState,gpuTimingError:diagnostic.gpuTimingError});
      } finally {if(!closed)estate.close();}
    }
    return result;
  }finally{await probe.timingPromise;probe.dispose();await disposeOwnedRenderer(renderer);canvas.remove();}
}
button.addEventListener('click',async()=>{
  window.estateBaseline=null;button.disabled=true;output.dataset.state='running';output.textContent='正在采样，请让标签页保持可见…';
  const mode=query.get('backend')??'webgl2', residency=query.get('residency')??'stream';
  try{
    if(!['webgpu','webgl2'].includes(mode)||!['all','stream','hlod'].includes(residency))stop('Invalid benchmark case');
    const result=query.get('quality')==='1'
      ? await (await import('./forest-quality.js')).runForestQuality(mode)
      : await measure(mode,residency);
    window.estateBaseline={schema:1,browser:navigator.userAgent,three:THREE.REVISION,route,
      routeSamples:(route.length-1)*intervals,scope:'visual-only; sampled GPU render total where supported, no per-pass/physics/audio timings',...result};
    output.textContent=JSON.stringify(window.estateBaseline,null,2);output.dataset.state='done';
  }catch(error){
    window.estateBaseline={schema:1,error:error.message,code:error.code??null};
    output.textContent=error.message;output.dataset.state='error';
  }finally{button.disabled=false;}
});
document.querySelector('#assets').textContent=assets.length+' 个仓库 GLB 类型；同一条路线往返两次，分别清理每次打开的资源。';
