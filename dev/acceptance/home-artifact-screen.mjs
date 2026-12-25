// Build the opt-in desk consumer first (see examples/interactive-home/README.md).
// The real Home renderer receives only private PNG frames, never the authoring tool.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {chromium} from '@playwright/test';
import sharp from 'sharp';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';
import {bindAgentCreativeTool} from '../../apps/agent-host/AgentCreativeTool.mjs';
import {bindHomeArtifactViewer} from '../../examples/interactive-home/artifact-viewer.mjs';

if(!process.argv[2])throw Error('Usage: home-artifact-screen.mjs <built-consumer>');
const consumer=resolve(process.argv[2]),require=createRequire(join(consumer,'package.json'));
const {preview}=await import(pathToFileURL(require.resolve('vite')).href);
const server=await preview({root:consumer,configFile:join(consumer,'desk.vite.config.js'),preview:{host:'127.0.0.1',port:0}});
const origin='http://127.0.0.1:'+server.httpServer.address().port,principal={};
let browser,host,context;
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  host=createAgentComputerHost(browser,{creative:true,owners:[{actorId:'resident',principal}]});
  const tool=bindAgentCreativeTool(host,{actorId:'resident',principal});
  await tool.execute({action:'open'});
  const write=(path,content)=>tool.execute({action:'write',path,content});
  const author=async(text,color)=>{
    await write('desk.html','<h1>'+text+'</h1><p>My private room page</p>');
    await write('desk.css','body {color: white; background-color: '+color+';}');
    return tool.execute({action:'preview',path:'desk.html',stylePath:'desk.css'});
  };
  assert.match((await author('First draft','#d12524')).text,/First draft/);
  context=await browser.newContext({viewport:{width:960,height:640},serviceWorkers:'block'});
  const viewer=await context.newPage(),errors=[];
  viewer.on('pageerror',err=>errors.push(err.message));
  let frames=0;
  await bindHomeArtifactViewer(viewer,{origin,capture:async()=>{
    frames++;return host.dispatch(principal,{actorId:'resident',action:'artifact.frame'});
  }});
  const ready=async page=>{
    await page.goto(origin+'/desk.html?cup=kitchen');
    await page.waitForFunction(()=>typeof window.observeHomeDesk==='function'||document.querySelector('#note')?.dataset.error,null,{timeout:90000});
    assert.equal(await page.locator('#note').getAttribute('data-error'),null);
  };
  const waitReason=reason=>viewer.waitForFunction(r=>document.querySelector('#screen').dataset.reason===r,reason);
  const guest=await context.newPage();
  await ready(guest);assert.equal(await guest.locator('#artifact').isVisible(),false);
  assert.equal(await guest.evaluate(()=>typeof window.homeArtifactFrame),'undefined');await guest.close();
  await ready(viewer);assert.equal(frames,0);
  assert.equal(await viewer.evaluate(()=>typeof window.homeDeskGrant),'undefined');
  await viewer.locator('#artifact').click();await waitReason('artifact');
  const point=await viewer.evaluate(()=>window.studyMonitorPoint());
  const clip={x:Math.round(point.x)-5,y:Math.round(point.y)-5,width:10,height:10};
  const sample=async()=>{
    const image=await viewer.screenshot({clip}),{data}=await sharp(image).removeAlpha().raw().toBuffer({resolveWithObject:true});
    const mean=[0,0,0];for(let i=0;i<data.length;i++)mean[i%3]+=data[i];
    return {rgb:mean.map(n=>Math.round(n/(data.length/3))),sha256:createHash('sha256').update(image).digest('hex')};
  };
  const before=await sample();assert.ok(before.rgb[0]>before.rgb[1]+50,JSON.stringify(before));
  assert.match((await author('Revised notebook','#247c43')).text,/Revised notebook/);
  await viewer.locator('#artifact').click();await viewer.waitForFunction(()=>!document.querySelector('#artifact').disabled);
  await waitReason('artifact');
  const after=await sample();
  assert.ok(after.rgb[1]>after.rgb[0]+30,JSON.stringify(after));assert.notEqual(before.sha256,after.sha256);
  if(process.argv[3])await viewer.screenshot({path:process.argv[3]});
  const oldFrames=frames;await viewer.mouse.click(point.x,point.y);await viewer.waitForFunction(()=>!document.querySelector('#artifact').disabled);
  assert.equal(frames,oldFrames); // no input capability for the private page
  assert.equal(await viewer.evaluate(()=>window.observeHomeDesk().display.source),'remote');
  await tool.execute({action:'close'});await viewer.locator('#artifact').click();await waitReason('unavailable');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({chromium:browser.version(),first:before,revised:after,frames,guestDenied:true,closedFallback:true,pageErrors:errors}));
}finally{try{await host?.close();await context?.close();}finally{await browser?.close();await server.close();}}
