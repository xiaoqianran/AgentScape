import {chromium} from 'playwright';
import {preview} from 'vite';
import {resolve} from 'node:path';

const builds=process.argv.slice(2);
if(!builds.length)throw Error('Usage: node dev/benchmarks/webgpu-first-frame.mjs <dist> [...]');
const runs=Math.max(1,Number(process.env.AGENTSCAPE_GPU_RUNS)||3);
const routes=(process.env.AGENTSCAPE_GPU_WORLDS||'woodland-workshop,grand-urban-block').split(',');
const percentile=(values,q)=>values.length?[...values].sort((a,b)=>a-b)[Math.ceil(values.length*q)-1]:null;
for(const entry of builds){
  const [dir,variant='off']=entry.split('@');
  const server=await preview({build:{outDir:resolve(dir)},preview:{host:'127.0.0.1',port:4202,strictPort:true}});
  try{
    for(const world of routes)for(let run=0;run<runs;run++){
      // A fresh browser process also drops the process-local GPU pipeline cache.
      const browser=await chromium.launch({headless:false,args:['--enable-unsafe-webgpu','--enable-features=WebGPUDeveloperFeatures']});
      try{
        const page=await browser.newPage({viewport:{width:1280,height:800}});
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        await page.addInitScript(()=>{
          const trace={adapter:null,operations:{},frames:[],firstSubmit:null,firstFrame:null,atFrame:null,gpuDoneMs:null,longTasks:[],errors:[]};
          window.__gpuTrace=trace;
          let queue=null;
          try{new PerformanceObserver(list=>{for(const e of list.getEntries())trace.longTasks.push({start:e.startTime,duration:e.duration});}).observe({type:'longtask',buffered:true});}catch{}
          const mark=performance.mark.bind(performance);
          performance.mark=function(name,...args){
            const result=mark(name,...args);
            if(name==='agentscape:studio:first-frame' && trace.atFrame===null){
              trace.atFrame=structuredClone(trace.operations);
              trace.firstFrame=performance.now();
              queue?.onSubmittedWorkDone().then(()=>{trace.gpuDoneMs=performance.now()-trace.firstFrame;},error=>trace.errors.push(String(error)));
            }
            return result;
          };
          const tally=(name,ms,bytes=0)=>{
            const row=trace.operations[name]||={count:0,totalMs:0,maxMs:0,bytes:0};
            row.count++;row.totalMs+=ms;row.maxMs=Math.max(row.maxMs,ms);row.bytes+=bytes;
          };
          const original=navigator.gpu?.requestAdapter;
          if(original)navigator.gpu.requestAdapter=async function(...args){
            const adapter=await original.apply(this,args);
            if(adapter){const i=adapter.info;trace.adapter={vendor:i.vendor,architecture:i.architecture,isFallbackAdapter:i.isFallbackAdapter};}
            return adapter;
          };
          for(const [proto,names] of [[globalThis.GPUDevice?.prototype,['createRenderPipeline','createRenderPipelineAsync','createComputePipeline','createComputePipelineAsync','createShaderModule','createBuffer','createTexture']],[globalThis.GPUQueue?.prototype,['writeBuffer','writeTexture','copyExternalImageToTexture','submit']]]){
            if(!proto)continue;
            for(const name of names){
              const fn=proto[name];if(!fn)continue;
              proto[name]=function(...args){
                const start=performance.now();
                const bytes=name==='createBuffer'?args[0]?.size||0:name==='writeBuffer'?args[2]?.byteLength||0:name==='writeTexture'?args[1]?.byteLength||0:0;
                const result=fn.apply(this,args);
                tally(name,performance.now()-start,bytes);
                if(name==='submit'){queue=this;if(trace.firstSubmit===null)trace.firstSubmit=performance.now();}
                return result;
              };
            }
          }
          let prev=null;
          function tick(t){if(prev!==null)trace.frames.push(t-prev);prev=t;

            if(trace.frames.length<600)requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        });
        await page.goto('http://127.0.0.1:4202/studio/?page=world&world='+encodeURIComponent(world)+'&renderer=webgpu&gpuTiming=1&gpuWarmup='+encodeURIComponent(variant),{waitUntil:'domcontentloaded',timeout:90000});
        await page.waitForFunction(()=>window.__agentScapeStartup?.some(x=>x.stage==='first-frame'),null,{timeout:90000});
        const first=await page.evaluate(()=>({phases:window.__agentScapeStartup,trace:structuredClone(window.__gpuTrace)}));
        if(first.trace.adapter?.vendor!=='nvidia'||first.trace.adapter.isFallbackAdapter)throw Error('Not native NVIDIA WebGPU: '+JSON.stringify(first.trace.adapter));
        await page.waitForTimeout(1800);
        const last=await page.evaluate(()=>({phases:window.__agentScapeStartup,trace:structuredClone(window.__gpuTrace),warmup:window.__agentScapeWarmup||null}));
        const frames=last.trace.frames.slice(first.trace.frames.length);
        console.log(JSON.stringify({build:dir,variant,world,run,adapter:first.trace.adapter,firstFrameMs:first.phases.find(x=>x.stage==='first-frame').elapsedMs,workspaceMs:last.phases.find(x=>x.stage==='workspace-ready')?.elapsedMs,firstSubmitMs:first.trace.firstSubmit,preFirstFrame:first.trace.atFrame||first.trace.operations,gpuDoneAfterSubmitMs:last.trace.gpuDoneMs,phases:last.phases,warmup:last.warmup,longTasksBeforeFrame:last.trace.longTasks.filter(e=>e.start<last.trace.firstFrame),postFrameP95:percentile(frames,.95),maxFrameMs:Math.max(...last.trace.frames),errors}));
        if(errors.length)throw Error(errors.join('; '));
      }finally{await browser.close();}
    }
  }finally{await new Promise((ok,fail)=>server.httpServer.close(e=>e?fail(e):ok()));}
}
