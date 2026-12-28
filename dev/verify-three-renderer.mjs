// Probe the real npm package under test without altering its manifests or
// installing it into an unsupported consumer's peer dependency tree.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import sharp from 'sharp';
const root=resolve(import.meta.dirname,'..'),lane=process.argv[2]||'stable',browserCheck=process.argv.includes('--browser');
const tmp=mkdtempSync(join(tmpdir(),'agentscape-three-probe-'));
const npm=(args)=>execFileSync(process.execPath,[process.env.npm_execpath,...args],{cwd:tmp,encoding:'utf8',stdio:['ignore','pipe','inherit']});
let server,browser;
try{
  const local=lane==='stable';
  if(!local&&!['latest','next'].includes(lane))throw Error('Unknown renderer probe lane '+lane);
  const version=local?JSON.parse(readFileSync(join(root,'node_modules/three/package.json'))).version:JSON.parse(npm(['view','three@'+lane,'version','--json','--prefer-online']));
  assert(typeof version==='string'&&version,'No exact upstream version for '+lane);
  if(!local){
    const [{filename}]=JSON.parse(npm(['pack','three@'+version,'--json','--silent','--ignore-scripts']));
    execFileSync('tar',['-xf',filename],{cwd:tmp});
  }
  const dir=local?join(root,'node_modules/three'):join(tmp,'package');
  const roots={'three':'build/three.module.js','three/webgpu':'build/three.webgpu.js','three/tsl':'build/three.tsl.js'};
  const paths=new Map(),named=new Map();
  for(const f of execFileSync('git',['ls-files','*.js','*.mjs','*.ts','*.tsx','*.html'],{cwd:root,encoding:'utf8',maxBuffer:8e6}).split(/\r?\n/).filter(Boolean)){
    if(!/^(application|apps|modules|foundation|sdk|examples)\//.test(f)||/\/(?:dist|node_modules)\//.test(f))continue;
    const text=readFileSync(join(root,f),'utf8');
    for(const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"](three\/(?:addons\/|examples\/jsm\/|src\/)[^'"\s]+\.js)['"]/g)){
      const path=match[1].replace(/^three\/addons\//,'three/examples/jsm/').slice(6);
      if(!paths.has(path))paths.set(path,new Set());paths.get(path).add(f);
    }
    // Only real static named imports from the core entrypoints; do not infer
    // APIs from property access on objects or from authored shader strings.
    for(const [,clause,spec] of text.matchAll(/^\s*import\s*\{([^{}]+)\}\s*from\s*['"](three(?:\/webgpu|\/tsl)?)['"]/gm)){
      if(!named.has(spec))named.set(spec,new Map());
      for(const field of clause.split(',').map(v=>v.trim().split(/\s+/)[0]).filter(v=>/^[\w$]+$/.test(v))){
        if(!named.get(spec).has(field))named.get(spec).set(field,new Set());named.get(spec).get(field).add(f);
      }
    }
  }
  const missing=[];
  for(const [path,files] of paths)if(!existsSync(join(dir,path)))missing.push({path,files:[...files]});
  for(const [spec,fields] of named){
    const ns=await import(pathToFileURL(join(dir,roots[spec])));
    for(const [name,files] of fields)if(!(name in ns))missing.push({specifier:spec,name,files:[...files]});
  }
  console.log(JSON.stringify({lane,version,paths:paths.size,namedExports:[...named.values()].reduce((n,m)=>n+m.size,0),missing,peerCompatibilityNotProven:!local}));
  assert.equal(missing.length,0,'Three.js renderer API/path regression');
  if(browserCheck){
    const map=Object.fromEntries(Object.entries(roots).map(([k,v])=>[k,'/'+v]));
    map['three/addons/']='/examples/jsm/';
    server=createServer((req,res)=>{
      const url=new URL(req.url,'http://localhost').pathname;
      if(url==='/'){res.setHeader('Content-Type','text/html');return res.end('<link rel="icon" href="data:,"><script type="importmap">'+JSON.stringify({imports:map})+'</script>');}
      if(!/^\/(build|examples\/jsm)\/[a-zA-Z0-9_./-]+\.js$/.test(url)||url.includes('..'))return res.writeHead(404).end();
      const file=join(dir,url);if(!existsSync(file))return res.writeHead(404).end();
      res.setHeader('Content-Type','application/javascript');res.end(readFileSync(file));
    });
    await new Promise(y=>server.listen(0,'127.0.0.1',y));
    browser=await chromium.launch({...(process.env.AGENTSCAPE_GPU_BROWSER?{channel:process.env.AGENTSCAPE_GPU_BROWSER}:{}),headless:true,args:['--enable-unsafe-swiftshader',...(process.env.AGENTSCAPE_GPU_BROWSER?['--enable-gpu',...(process.platform==='win32'?['--use-angle=d3d11']:[])]:[])]});
    const page=await browser.newPage({viewport:{width:240,height:180}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    await page.goto('http://127.0.0.1:'+server.address().port);
    const render=async forceWebGL=>{
      const T=await import('three/webgpu'),{pass,mrt,output,normalView,vec4,vec3}=await import('three/tsl');
      const {ao}=await import('three/addons/tsl/display/GTAONode.js');
      if(!forceWebGL&&!await navigator.gpu?.requestAdapter())return {unsupported:'no WebGPU adapter'};
      const r=new T.WebGPURenderer({forceWebGL,alpha:false});await r.init();r.setSize(240,180);document.body.replaceChildren(r.domElement);
      const scene=new T.Scene();scene.background=new T.Color('#234567');
      const camera=new T.PerspectiveCamera(50,4/3,.1,100);camera.position.set(2,2,3);camera.lookAt(0,0,0);
      scene.add(new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({color:0xe9a136})),new T.HemisphereLight(0xffffff,0x112233,2));
      const p=pass(scene,camera,{samples:0});p.setMRT(mrt({output,normal:normalView}));
      const visibility=ao(p.getTextureNode('depth'),p.getTextureNode('normal'),camera);
      const fx=new T.RenderPipeline(r);fx.outputNode=p.getTextureNode('output').mul(vec4(vec3(visibility.getTextureNode().r),1));
      fx.render();await r.backend.device?.queue.onSubmittedWorkDone();
      window.__release=()=>{fx.dispose();visibility.dispose();p.dispose();r.dispose();};
      return {backend:r.backend.isWebGPUBackend?'webgpu':r.backend.isWebGLBackend?'webgl2':'unknown',revision:T.REVISION};
    };
    for(const forceWebGL of [true,false]){
      const info=await page.evaluate(render,forceWebGL);
      if(info.unsupported){console.log(JSON.stringify({lane,webgpu:'not run',reason:info.unsupported}));continue;}
      assert.equal(info.backend,forceWebGL?'webgl2':'webgpu','Renderer did not select expected backend');
      const channels=(await sharp(await page.locator('canvas').screenshot()).stats()).channels.slice(0,3);
      assert(channels.some(c=>c.stdev>5),'Rendered output was blank');
      await page.evaluate(()=>window.__release());
      console.log(JSON.stringify({lane,...info,pixelStdev:channels.map(c=>Math.round(c.stdev))}));
    }
    assert.deepEqual(errors,[]);
  }
}finally{await browser?.close();if(server)await new Promise(y=>server.close(y));rmSync(tmp,{recursive:true,force:true});}

