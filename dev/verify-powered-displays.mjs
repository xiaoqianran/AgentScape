// Browser gate on an independent physical consumer install. This script only
// copies the example into the supplied *empty example subdirectory*, not dependencies.
import assert from 'node:assert/strict';
import {copyFile,mkdir,realpath,readFile} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {build,preview} from 'vite';
import sharp from 'sharp';

if(!process.argv[2]) throw new Error('Pass the external npm consumer directory (see example README)');
const root=await realpath(process.argv[2]), repo=await realpath(fileURLToPath(new URL('../',import.meta.url)));
if(root===repo || root.startsWith(repo+sep)) throw new Error('Independent consumer required');
const versions={};
for(const name of ['agentscape3d','agentscape3d-extras','three']) {
  const installed=await realpath(join(root,'node_modules',name));
  assert.ok(installed.startsWith(root+sep),'External physical '+name+' required');
  versions[name]=JSON.parse(await readFile(join(installed,'package.json'),'utf8')).version;
}
const dir=join(root,'powered-displays');
await mkdir(dir); // never overwrite other source or results
for(const name of ['index.html','main.js','contract.mjs','contract-types.mts','package.json'])
  await copyFile(new URL('../examples/powered-displays/'+name,import.meta.url),join(dir,name));
execFileSync(process.execPath,[join(dir,'contract.mjs')],{stdio:'inherit'});
execFileSync(process.execPath,[join(repo,'node_modules/typescript/bin/tsc'),'--strict','--skipLibCheck','--noEmit','--target','ES2022','--module','NodeNext','contract-types.mts'],{cwd:dir,stdio:'inherit'});
const config={root:dir,configFile:false,logLevel:'warn',build:{target:'esnext'}};
await build(config);
const server=await preview({...config,preview:{host:'127.0.0.1',port:0}});
let browser;
try {
  browser=await chromium.launch({args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1000,height:600},deviceScaleFactor:1});
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
  const canvas=page.locator('#view');
  const colors=async()=>{
    await page.waitForFunction(()=>document.querySelector('output')?.textContent==='Ready');
    const {data,info}=await sharp(await canvas.screenshot()).removeAlpha().raw().toBuffer({resolveWithObject:true});
    return [0.25,0.75].map(x=>{const i=(Math.floor(info.height*.62)*info.width+Math.floor(info.width*x))*info.channels;
      return Array.from(data.subarray(i,i+3));});
  };
  const before=await colors();
  assert.deepEqual(before,[[171,87,56],[40,121,104]]);
  await page.getByRole('button',{name:'Show published living-tv'}).click();
  const tvPublished=await colors();assert.deepEqual(tvPublished,[[25,90,145],before[1]]);
  await page.getByRole('button',{name:'Show published hall-board'}).click();
  const bothPublished=await colors();assert.deepEqual(bothPublished,[tvPublished[0],[186,128,46]]);
  await page.getByRole('button',{name:'Revoke publication living-tv'}).click();
  const revoked=await colors();assert.deepEqual(revoked,[before[0],bothPublished[1]]);
  await page.getByRole('button',{name:'Show published living-tv'}).click();
  assert.deepEqual(await colors(),revoked);assert.equal(await page.locator('output').getAttribute('data-error'),'DISPLAY_SOURCE_FORBIDDEN');
  await page.getByRole('button',{name:'Switch living-tv'}).click();
  const after=await colors();assert.deepEqual(after,[[24,36,49],bothPublished[1]]);
  await page.reload();const restored=await colors();assert.deepEqual(restored,[after[0],before[1]]);
  await page.getByRole('button',{name:'Switch hall-board'}).click();
  assert.deepEqual(await colors(),[after[0],after[0]]);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({versions,browser:browser.version(),before,tvPublished,bothPublished,revoked,after,restored,reloaded:true,pageErrors:errors}));
} finally { await browser?.close(); await server.close(); }
