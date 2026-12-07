import {mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import {build} from 'vite';
import {evaluateHillclimb} from './postfx-hillclimb-policy.mjs';
import {guideSource,guidePipeline,cloudSkipSource} from './postfx-hillclimb-algorithms.mjs';

// The candidate is generated in a temporary directory. Never change production
// shader source while measuring, and never retain a candidate automatically.
const variant=process.argv[2]??'gtao-load';
if(!['cloud','cloud-skip','gtao-load','gtao-gather','gtao-guide','profile'].includes(variant))
  throw Error('Usage: node dev/experiments/world/postfx-hillclimb.mjs cloud|cloud-skip|gtao-load|gtao-gather|gtao-guide|profile');
const root=process.cwd(),fixture=path.join(root,'.tmp','postfx-hillclimb-'+process.pid),dist=path.join(fixture,'dist');
const replace=(source,a,b)=>{if(source.split(a).length!==2)throw Error('BENCHMARK_BASELINE_CHANGED: '+a.slice(0,90));return source.replace(a,b);};
let server,browser;
try{
 await mkdir(fixture,{recursive:true});
 const rendering=path.join(root,'modules/rendering');
 let pipeline=await readFile(path.join(rendering,'WebGpuPostFxPipeline.js'),'utf8');
 pipeline=pipeline.replace("from './VolumetricClouds.js'","from '/modules/rendering/VolumetricClouds.js'").replace("from './GtaoReconstruction.js'","from '/modules/rendering/GtaoReconstruction.js'");
 if(variant==='cloud-skip'){
   const source=cloudSkipSource(await readFile(path.join(rendering,'VolumetricClouds.js'),'utf8'));
   await writeFile(path.join(fixture,'CandidateClouds.js'),source);
   pipeline=replace(pipeline,"from '/modules/rendering/VolumetricClouds.js'","from './CandidateClouds.js'");
 }else if(variant==='gtao-guide'){
   const source=guideSource(await readFile(path.join(rendering,'GtaoReconstruction.js'),'utf8'));
   await writeFile(path.join(fixture,'CandidateGtao.js'),source);
   pipeline=guidePipeline(replace(pipeline,"from '/modules/rendering/GtaoReconstruction.js'","from './CandidateGtao.js'"));
 }else if(variant==='cloud'){
   let source=await readFile(path.join(rendering,'VolumetricClouds.js'),'utf8');
   source=replace(source,'const transmission=float(1).toVar(),scatter=vec3(0).toVar();','const transmission=float(1).toVar();');
   source=replace(source,'        scatter.addAssign(light.mul(transmission).mul(absorb.oneMinus()));\n','');
   source=replace(source,'      result.assign(vec4(scatter,transmission.oneMinus()));','      const opacity=transmission.oneMinus().toVar();\n      result.assign(vec4(light.mul(opacity),opacity));');
   await writeFile(path.join(fixture,'CandidateClouds.js'),source);
   pipeline=replace(pipeline,"from '/modules/rendering/VolumetricClouds.js'","from './CandidateClouds.js'");
 }else if(variant!=='profile'){
   let source=await readFile(path.join(rendering,'GtaoReconstruction.js'),'utf8');
   if(variant==='gtao-load')source=replace(source,
      'const read=(x,y)=>depthTexture.sample(base.add(vec2(x,y)).clamp(vec2(0),size.sub(1)).add(.5).div(size)).r;',
      'const read=(x,y)=>depthTexture.load(base.add(vec2(x,y)).clamp(vec2(0),size.sub(1))).r;');
   else{
     const start=source.indexOf('  const guideDepth='),end=source.indexOf('  return Fn(()=>{',start);
     if(start<0||end<0)throw Error('BENCHMARK_BASELINE_CHANGED');
     source=source.slice(0,start)+`  const gatherDepth=depthTexture.gather();
  gatherDepth.referenceNode=null;
  gatherDepth.mergeable=false;
  const guideDepth=(uv)=>{
    const g=gatherDepth.sample(uv).toVar();
    return projectionDepth(reversedDepth?g.x.max(g.y).max(g.z).max(g.w):g.x.min(g.y).min(g.z).min(g.w),near,far);
  };
`+source.slice(end);
   }
   await writeFile(path.join(fixture,'CandidateGtao.js'),source);
   pipeline=replace(pipeline,"from '/modules/rendering/GtaoReconstruction.js'","from './CandidateGtao.js'");
 }
 const candidatePath=path.join(fixture,'CandidatePipeline.js');
 await writeFile(candidatePath,pipeline);
 const entry=variant==='profile'
   ?'import {measurePostFxCost} from "/dev/experiments/world/postfx-cost-browser.mjs";window.runExperiment=measurePostFxCost;'
   :'import {runHillclimb} from "/dev/experiments/world/postfx-hillclimb-browser.mjs";window.runExperiment=runHillclimb;';
 await writeFile(path.join(fixture,'index.html'),'<!doctype html><meta charset="UTF-8"><link rel="icon" href="data:,"><body style="margin:0"><main></main><script type="module">'+entry+'</script>');
 console.log('BENCH_BUILD',variant);
 await build({configFile:false,root,logLevel:'error',plugins:[{name:'hillclimb-candidate',resolveId(id){if(id==='virtual:postfx-hillclimb-candidate')return candidatePath;}}],
   build:{outDir:dist,emptyOutDir:true,rollupOptions:{input:path.join(fixture,'index.html')}}});
 const mime={'.js':'application/javascript','.html':'text/html','.css':'text/css','.glb':'model/gltf-binary','.wasm':'application/wasm','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.hdr':'application/octet-stream'};
 server=createServer(async(req,res)=>{
   try{const file=path.resolve(dist,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(!file.startsWith(dist+path.sep))throw Error('BAD_PATH');
     const data=await readFile(file);res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(data);}
   catch{res.statusCode=404;res.end('not found');}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({executablePath:chromium.executablePath(),headless:true,timeout:15000,args:[
   '--enable-unsafe-webgpu','--enable-gpu',...(process.platform==='win32'?['--use-angle=d3d11']:[]),
   '--disable-software-rasterizer','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
 const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:1}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400)errors.push('HTTP '+r.status()+' '+r.url());});
 page.on('console',m=>{if(['error','warning'].includes(m.type()))console.log('GPU_CONSOLE',m.text().slice(0,1000));});
 await page.exposeFunction('hillclimbSample',sample=>console.log('PAIR',JSON.stringify(sample)));
 await page.exposeFunction('hillclimbImage',sample=>console.log('IMAGE',JSON.stringify(sample)));
 await page.goto('http://127.0.0.1:'+server.address().port+'/'+path.relative(root,fixture).split(path.sep).join('/')+'/index.html',{timeout:15000,waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.runExperiment,{},{timeout:20000});
 // The ablation helper predates the strict adapter gate; verify its browser here.
 const adapter=await page.evaluate(async()=>{const a=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'});return a?{vendor:a.info.vendor,architecture:a.info.architecture,fallback:a.info.isFallbackAdapter}:null;});
 if(adapter?.vendor!=='nvidia'||adapter.fallback!==false)throw Error('HARDWARE_REQUIRED '+JSON.stringify(adapter));
 const report=await page.evaluate(v=>window.runExperiment({width:3840,height:2160,warmup:12,frames:24,pairs:5,variant:v}),variant);
 if(errors.length)throw Error('BROWSER_ERRORS: '+errors.join('; '));
 console.log('HILLCLIMB',JSON.stringify({variant,adapter,...report}));
 if(variant!=='profile'){
   const gate=evaluateHillclimb(report);console.log('DECISION',JSON.stringify(gate));
   if(!gate.valid)throw Error('INVALID_HILLCLIMB '+gate.reason);
 }
}finally{
 try{await browser?.close();}finally{if(server)await new Promise(resolve=>server.close(resolve));await rm(fixture,{recursive:true,force:true});}
}
