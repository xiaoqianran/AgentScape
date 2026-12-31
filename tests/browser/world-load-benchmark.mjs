// Optional real-browser first-frame benchmark, never part of the default test suite.
// Usage: node tests/browser/world-load-benchmark.mjs <world-directory> <output-json> [formats...]
import {createServer} from 'vite';
import {createReadStream} from 'node:fs';
import {stat,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {chromium} from 'playwright';
import sharp from 'sharp';

const [directory,output,...requested]=process.argv.slice(2);
if(!directory||!output)throw new Error('Provide world directory and output JSON');
const dir=resolve(directory),port=Number(process.env.AGENTSCAPE_BENCH_PORT||4493),origin='http://127.0.0.1:'+port;
const files={json:'world.bundle.json',scape:'world.streamed.scape',asworld:'world.streamed.asworld'};
const formats=requested.length?requested:['scape','json','asworld','progressive','json','scape','asworld'];
if(formats.some(f=>!Object.hasOwn(files,f)&&f!=='progressive'))throw new Error('Unknown benchmark format');
process.env.VITEST='1';
const cacheDir=await mkdtemp(join(tmpdir(),'agentscape-load-benchmark-'));
let vite,browser;
try{
  vite=await createServer({cacheDir,server:{host:'127.0.0.1',port,strictPort:true,watch:null},plugins:[{name:'local-bench-files',configureServer(server){
    server.middlewares.use('/__bench_assets',async(req,res)=>{
      const key=req.url.split('?')[0].slice(1);
      if(!Object.hasOwn(files,key)){res.writeHead(404);return res.end();}
      try{
        const file=join(dir,files[key]),size=(await stat(file)).size;
        res.writeHead(200,{'Content-Length':size,'Content-Type':'application/octet-stream','Cache-Control':'no-store'});
        createReadStream(file,{highWaterMark:512*1024}).pipe(res);
      }catch(error){res.writeHead(500);res.end(String(error));}
    });
  }}]});
  await vite.listen();
  browser=await chromium.launch({...(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{}),headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
  const script=`
    import {AgentScape,WorldStorage,MemoryWorldBlocks} from '/sdk/engine/src/index.ts';
    import {managedHostWorld} from '/application/scene/ManagedHostBindings.js';
    const options={canvas:document.querySelector('#view'),rendererMode:'webgl2',autoStart:false};
    const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Load test',environment:{type:'builtin',id:'blank-world'},objects:[]};
    const nextFrame=()=>new Promise(requestAnimationFrame);
    window.run=async format=>{
      const started=performance.now();let scene,transferMs;
      const response=await fetch('/__bench_assets/'+(format==='progressive'?'asworld':format));
      if(!response.ok)throw Error('input fetch failed '+response.status);
      if(format==='json'||format==='scape'){
        const bundle=format==='json'?await response.text():await response.arrayBuffer();transferMs=performance.now()-started;
        scene=await AgentScape.open({...options,bundle});
      }else{
        scene=await AgentScape.open({...options,project});
        const storage=new WorldStorage(new MemoryWorldBlocks({maxBytes:64*1024*1024}));
        const reader=response.body.getReader();
        async function* chunks(){
          try{for(;;){const {value,done}=await reader.read();if(done)break;for(let i=0;i<value.length;i+=1048576)yield value.subarray(i,Math.min(value.length,i+1048576));}transferMs=performance.now()-started;}
          finally{reader.releaseLock();}
        }
        await scene.importWorld(storage,chunks(),{active:format==='progressive'?'bounded':'saved',maxActiveEntities:format==='progressive'?8:256});
      }
      const runtimeReady=performance.now()-started,world=managedHostWorld(scene);
      world.rendering.setCreativeView(true);
      scene.frame(performance.now());await nextFrame();scene.frame(performance.now());await nextFrame();
      const gl=document.querySelector('#view canvas')?.getContext('webgl2');gl?.finish();
      const firstFrame=performance.now()-started;
      const count=scene.observe().objects.length,active=[...world.store.entries()].filter(([id,r])=>r.active!==false).length;
      window.benchmarkScene=scene;
      return {format,transferMs:Math.round(transferMs),runtimeReadyMs:Math.round(runtimeReady),firstFrameMs:Math.round(firstFrame),count,active,renderTriangles:world.rendering.renderer.info?.render?.triangles??null,backend:world.rendering.diagnostics().backend};
    };
    window.loaded=true;
  `;
  const results=[];
  for(const format of formats){
    const context=await browser.newContext({viewport:{width:1000,height:620},deviceScaleFactor:1});
    const page=await context.newPage();const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    try{
      await page.route(origin+'/__scape_load_bench',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><style>html,body{margin:0}#view{width:100vw;height:100vh}</style><div id="view"></div><script type="module" src="/__scape_load_bench.js"></script>'}));
      await page.route(origin+'/__scape_load_bench.js',r=>r.fulfill({contentType:'text/javascript',body:script}));
      await page.goto(origin+'/__scape_load_bench');
      await page.waitForFunction(()=>window.loaded===true,null,{timeout:90000});
      const row=await page.evaluate(f=>window.run(f),format);
      const image=await page.locator('#view canvas').screenshot();
      const stats=await sharp(image).stats();
      row.nonblankStddev=Math.max(...stats.channels.slice(0,3).map(x=>x.stdev));row.errors=errors;
      if(!row.count||row.nonblankStddev<4||errors.length)throw Error(JSON.stringify(row));
      results.push(row);console.log(JSON.stringify(row));
      await page.evaluate(()=>window.benchmarkScene.close());
    }finally{await context.close();}
  }
  await writeFile(output,JSON.stringify({scope:'PC2 local HTTP, Chrome SwiftShader WebGL2, SDK module imports preloaded, first completed render after runtime import and gl.finish; not native GPU. ASWORLD transferMs includes inline verification and CAS writes.',results},null,2),{flag:'wx'});
} finally {
  await browser?.close();
  await vite?.close();
  await rm(cacheDir,{recursive:true,force:true});
}
