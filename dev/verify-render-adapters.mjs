// npm --prefix sdk/gaussian run verify  (add -- --browser for a real R3F Canvas)
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=resolve(import.meta.dirname,'..');
const worker=process.argv[2]==='--verify-in-temp';
// The child loads native Vite/Rolldown bindings. On Windows those files stay
// locked even after server.close(), until the process exits.
const temp=worker?process.argv[3]:mkdtempSync(join(tmpdir(),'agentscape-render-'));
const npm=(cwd,...args)=>execFileSync(process.execPath,[process.env.npm_execpath,...args],{cwd,encoding:'utf8'});
function bytes(dir) {
  return readdirSync(dir,{withFileTypes:true}).reduce((sum,file)=>{
    const path=join(dir,file.name);
    return sum+(file.isDirectory()?bytes(path):file.isFile()?statSync(path).size:0);
  },0);
}
const fixture=join(root,'tests/fixtures/render-adapters');
const read=file=>JSON.parse(readFileSync(file,'utf8'));

async function verifyWebGpu(dir) {
  // Optional: fails, rather than silently accepting a WebGL fallback.
  execFileSync(process.execPath,[join(root,'dev/build-sdk.mjs'),'--core'],{cwd:root,stdio:'inherit'});
  const coreResult=JSON.parse(npm(join(root,'sdk/typescript'),'pack','--ignore-scripts','--json','--silent','--pack-destination',temp));
  const core=(coreResult.agentscape3d??coreResult[0]).filename;
  npm(dir,'install','--no-fund','--no-audit','--prefer-offline',join(temp,core),'vite@8.3.8');
  cpSync(join(fixture,'webgpu'),dir,{recursive:true});
  const {createServer}=await import(pathToFileURL(join(dir,'node_modules/vite/dist/node/index.js')));
  const server=await createServer({root:dir,server:{host:'127.0.0.1',port:0},optimizeDeps:{include:['three/webgpu','agentscape3d','agentscape3d-gaussian','three-gsmesh','@sparkjsdev/spark']}});
  let browser;
  try {
    await server.listen();
    const {chromium}=await import('@playwright/test');
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined,
      args:['--enable-unsafe-webgpu','--enable-unsafe-swiftshader', ...(process.env.SOFTWARE_WEBGPU==='1'?['--use-gl=angle','--use-angle=swiftshader','--in-process-gpu']:[])]});
    const page=await browser.newPage(), errors=[];
    page.on('pageerror',error=>errors.push(String(error)));
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(()=>typeof window.measure==='function');
    const values=await page.evaluate(()=>window.measure());
    assert.equal(values.before,0);assert.ok(values.shown>25,JSON.stringify(values));
    assert.equal(values.after,0);assert.equal(values.sameHost,true);
    assert.deepEqual([...values.errors,...errors],[]);
    console.log('Real WebGPU and installed Core: '+JSON.stringify(values));
  } finally {try {await browser?.close();} finally {await server.close();}}
}

async function verifyBrowser(dir) {
  // Install the render stack only after measuring the isolated adapter itself.
  npm(dir,'install','--no-fund','--no-audit','--prefer-offline','react@19.3.1','react-dom@19.3.1',
    '@react-three/fiber@9.8.1','vite@8.3.8','three@0.187.0');
  // Reproduce a monorepo invocation: Vite root is the app, not process.cwd().
  const app=join(dir,'apps','warehouse');
  mkdirSync(app,{recursive:true});
  cpSync(join(fixture,'host'),app,{recursive:true});
  const {createServer}=await import(pathToFileURL(join(dir,'node_modules/vite/dist/node/index.js')));
  const server=await createServer({root:app,configFile:join(app,'vite.config.mjs'),server:{host:'127.0.0.1',port:0}});
  let browser;
  try {
    await server.listen();
    const {chromium}=await import('@playwright/test');
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined,args:['--enable-unsafe-swiftshader']});
    const page=await browser.newPage(), errors=[];
    page.on('pageerror',e=>errors.push(String(e)));
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(()=>window.candidates?.()[0]?.renders>0,null,{timeout:45000});
    const result=await page.evaluate(()=>{
      const [candidate]=window.candidates(), mesh=candidate.scene.getObjectByName('cup');
      return {source:candidate.source,mesh:mesh?.isMesh,hint:candidate.sourceHints.get(mesh)?.variable,
        camera:candidate.camera?.isCamera,renderer:candidate.renderer.isWebGLRenderer,active:candidate.isActive()};
    });
    assert.deepEqual(result,{source:'fiber',mesh:true,hint:'Cup',camera:true,renderer:true,active:true});
    await page.evaluate(()=>window.unmount());
    await page.waitForFunction(()=>window.candidates().length===0,null,{timeout:10000});
    assert.deepEqual(errors,[]);
    console.log('Real R3F Canvas discovered, mesh annotated, React unmount cleared registry; no page errors.');
  } finally {
    try {await browser?.close();} finally {await server.close();}
  }
}

if (!worker) {
  try {
    // Keep cleanup in the process that never imports the installed bindings;
    // execFileSync propagates failures and waits for the verifying process to exit.
    execFileSync(process.execPath,[import.meta.filename,'--verify-in-temp',temp,...process.argv.slice(2)],{stdio:'inherit'});
  } finally {rmSync(temp,{recursive:true,force:true,maxRetries:3});}
} else {
  for(const folder of ['gaussian','fiber']){
    const name='agentscape3d-'+folder, cwd=join(temp,folder);
    mkdirSync(cwd);
    writeFileSync(join(cwd,'package.json'),'{"name":"clean-consumer","private":true,"type":"module"}');
    const packed=JSON.parse(npm(join(root,'sdk',folder),'pack','--json','--silent','--pack-destination',temp));
    const pack=packed[name]??packed[0];
    npm(cwd,'install','--ignore-scripts','--no-audit','--no-fund','--prefer-offline',join(temp,pack.filename));
    const pkgs=Object.keys(read(join(cwd,'package-lock.json')).packages).filter(Boolean);
    const banned=['agentscape3d','agentscape3d-engine','sharp','@modelcontextprotocol/server','react','react-dom','@react-three/fiber','@dimforge/rapier3d-compat','jolt-physics','@recast-navigation/core','rolldown','vite',...(folder==='fiber'?['three','@sparkjsdev/spark','three-gsmesh']:['@babel/parser'])];
    assert.ok(!pkgs.some(p=>banned.some(id=>p.endsWith('node_modules/'+id))),JSON.stringify(pkgs));
    console.log(JSON.stringify({name,compressedBytes:pack.size,unpackedBytes:pack.unpackedSize,installedPackages:pkgs.length,installedBytes:bytes(join(cwd,'node_modules'))}));
    cpSync(join(fixture,folder+'.mjs'),join(cwd,'accept.mjs'));
    execFileSync(process.execPath,['accept.mjs'],{cwd,stdio:'inherit'});
    if(folder==='fiber'){
      cpSync(join(fixture,'fiber-types.mts'),join(cwd,'fiber-types.mts'));
      execFileSync(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),
        '--strict','--noEmit','--target','ES2022','--module','NodeNext','fiber-types.mts'],{cwd,stdio:'inherit'});
    }
    if(folder==='gaussian' && process.argv.includes('--webgpu'))await verifyWebGpu(cwd);
    if(folder==='fiber' && process.argv.includes('--browser'))await verifyBrowser(cwd);
  }
}
