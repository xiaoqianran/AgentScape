import {mkdtemp,readFile,writeFile,mkdir,cp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {build,preview} from 'vite';
import {chromium} from '@playwright/test';
import {importSourceFolder,exportSourceFolder} from '../../apps/studio/code-project/SourceFolder.js';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const cache=resolve('.tmp');
await mkdir(cache,{recursive:true});
const glbPath=join(cache,'native-cupboard.glb');
let glb;
try{glb=await readFile(glbPath);}catch(error){
  if(error.code!=='ENOENT')throw error;
  glb=execFileSync('curl',['-fsSL','--max-time','60','https://tevy.dev/models/cupboard/v2/lod0.glb']);
}
assert.equal(digest(glb),'3b8c8db407e4b4e0d76b221696f1eb68792b7a956ebbb0c6a2e5c66cb8eb2a31');
try{await writeFile(glbPath,glb,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}
const inputs=[];
for(const file of ['main.js','assembly.js','cupboard.glb']){
  const data=file.endsWith('.glb')?glb:await readFile(join('examples/code-project/native-cupboard',file));
  inputs.push({webkitRelativePath:'cupboard/'+file,size:data.length,text:async()=>data.toString(),arrayBuffer:async()=>data});
}
const source=await exportSourceFolder(await importSourceFolder(inputs));
await writeFile(join(cache,'native-cupboard.zip'),source);
const root=await mkdtemp(join(cache,'handoff-'));
const outDir=join(root,'dist');
await writeFile(join(root,'index.html'),'<body style="margin:0;height:100vh"><script type="module" src="../../dev/benchmarks/cupboard-runner.js"></script></body>');
const config={configFile:false,root,publicDir:false,logLevel:'error',build:{outDir,minify:false},
  preview:{host:'127.0.0.1',port:4187,strictPort:true}};
await build(config);
await cp('public/basis',join(outDir,'basis'),{recursive:true});
await cp('public/assets/agent-robot.glb',join(outDir,'assets/agent-robot.glb'));
const server=await preview(config);
async function run(archive,sending){
  const browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage();
    page.on('pageerror',e=>console.error(e.message));
    page.on('response',r=>{if(r.status()>=400)console.error(r.status(),r.url().slice(0,180));});
    await page.goto('http://127.0.0.1:4187/');
    await page.waitForFunction(()=>typeof window.runCupboard==='function');
    return await page.evaluate(([bytes,send])=>window.runCupboard(bytes,send),[Buffer.from(archive).toString('base64'),sending]);
  }finally{await browser.close();}
}
try{
  const a=await run(source,true);
  const handoff=Buffer.from(a.archive,'base64');
  const file=join(cache,'native-cupboard-open.zip');
  await writeFile(file,handoff);
  const received=await readFile(file);
  assert.equal(digest(received),digest(handoff));
  const b=await run(received,false);
  assert.notEqual(a.report.jobId,b.report.jobId);
  assert.notEqual(a.report.objectUuid,b.report.objectUuid);
  assert.equal(a.report.asset,b.report.asset);
  assert.ok(Math.abs(a.report.after-b.report.before)<.01);
  const result={status:'passed',zipSha256:digest(received),author:a.report,recipient:b.report,rejected:b.rejected};
  await writeFile(join(cache,'native-cupboard-report.json'),JSON.stringify(result,null,2)+'\n');
  process.stdout.write(JSON.stringify(result)+'\n');
}finally{await server.close();}
