// Offline, real Chromium. The host (not the model) verifies the DOM and rendered pixels.
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {createHash} from 'node:crypto';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';

import {bindAgentCreativeTool} from '../../apps/agent-host/AgentCreativeTool.mjs';
import {openArtifactMonitor} from './agent-artifact-monitor.mjs';

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
let requests=0;
const isolated={async newContext(options){
  assert.equal(options.javaScriptEnabled,false);assert.equal(options.offline,true);
  assert.equal(options.serviceWorkers,'block');assert.equal(options.acceptDownloads,false);
  const ctx=await browser.newContext(options);ctx.on('request',()=>requests++);return ctx;
}};
const a={},b={},owners=[{actorId:'author',principal:a},{actorId:'other',principal:b}];
const host=createAgentComputerHost(isolated,{owners,creative:true});
const call=(action,fields={})=>host.dispatch(a,{actorId:'author',action,...fields});
const tool=bindAgentCreativeTool(host,{actorId:'author',principal:a});
const write=(path,content)=>tool.execute({action:'write',path,content});
const preview=()=>tool.execute({action:'preview',path:'home/index.html',stylePath:'home/page.css'});
const hash=async frame=>createHash('sha256').update(Buffer.from(await frame.arrayBuffer())).digest('hex');
const denied=(p,code)=>assert.rejects(p,{code});
let fresh,short,monitor;
try{
  await denied(call('artifact.list'),'WORKSPACE_NOT_OPEN');
  await tool.execute({action:'open'});
  const other=(action,fields={})=>host.dispatch(b,{actorId:'other',action,...fields});
  await other('open');
  await write('home/index.html','<h1>First draft</h1><p>Private page.</p>');
  await write('home/page.css','body { background-color: #174d71; color:white; }');
  assert.match((await preview()).text,/First draft/);
  assert.equal(await browser.contexts()[0].pages()[1].getByRole('heading').innerText(),'First draft');
  const before=await hash(await call('artifact.frame'));
  monitor=await openArtifactMonitor(browser,()=>call('artifact.frame'));
  assert.deepEqual(await monitor.sample(),[23,77,113,255]);
  await denied(tool.execute({action:'list',actorId:'other'}),'ARTIFACT_BAD_COMMAND');
  await denied(tool.execute({action:'export'}),'ARTIFACT_BAD_COMMAND');
  await write('home/index.html','<h1>Revised page</h1><p>Second edition.</p>');
  await write('home/page.css','body { background-color: #347353; color:white; }');
  await denied(call('artifact.frame'),'ARTIFACT_NO_PREVIEW');
  assert.match((await preview()).text,/Second edition/);
  const after=await hash(await call('artifact.frame'));assert.notEqual(before,after);
  assert.deepEqual(await monitor.sample(),[52,115,83,255]);
  const image=await tool.execute({action:'frame'});assert.equal(createHash('sha256').update(Buffer.from(image.data,'base64')).digest('hex'),after);
  await monitor.close();monitor=null;
  assert.deepEqual(await other('artifact.list'),{paths:[]});
  await denied(other('artifact.read',{path:'home/index.html'}),'ARTIFACT_NOT_FOUND');
  for(const action of ['artifact.list','artifact.write','artifact.read','artifact.delete','artifact.preview','artifact.export','artifact.import','artifact.frame']){
    await denied(host.dispatch(b,{actorId:'author',action}),'WORKSPACE_FORBIDDEN');
  }
  for(const path of ['../book.html','C:/book.html','/book.html','a\\b.html','a//b.html','https://ex.invalid/x.html'])
    await denied(write(path,'no'),'ARTIFACT_BAD_PATH');
  await denied(write('big.txt','大'.repeat(5500)),'ARTIFACT_BAD_CONTENT');
  await denied(call('artifact.preview',{path:'https://example.invalid/'}),'ARTIFACT_BAD_PATH');
  const snapshot=await call('artifact.export');
  assert.deepEqual(Object.keys(snapshot),['version','files']);
  await denied(call('artifact.import',{snapshot:{...snapshot,token:'not-state'}}),'ARTIFACT_BAD_SNAPSHOT');
  await denied(call('artifact.import',{snapshot:{version:1,files:[...snapshot.files,{path:'../bad.txt',content:'bad'}]}}),'ARTIFACT_BAD_PATH');
  assert.deepEqual(await call('artifact.export'),snapshot);
  for(const html of ['<script>throw 1</script>','<img src="https://invalid.example/x">','<iframe srcdoc="<b>hidden</b>"></iframe>',
    '<p style="background-image:url(https://invalid.example/x)">page</p>','<style>@import "https://example.invalid"</style>']){
    await write('unsafe.html',html);
    await denied(call('artifact.preview',{path:'unsafe.html'}),'ARTIFACT_UNSUPPORTED_PREVIEW');
    await denied(call('artifact.frame'),'ARTIFACT_NO_PREVIEW');
  }
  await call('artifact.delete',{path:'unsafe.html'});
  assert.deepEqual(await call('artifact.export'),snapshot);
  await call('close');await denied(call('artifact.frame'),'WORKSPACE_NOT_OPEN');
  await tool.execute({action:'open'});assert.deepEqual(await call('artifact.export'),snapshot);
  await host.close();assert.equal(browser.contexts().length,0);
  fresh=createAgentComputerHost(isolated,{owners,creative:true});
  const run=(action,fields={})=>fresh.dispatch(a,{actorId:'author',action,...fields});
  await run('open');assert.deepEqual(await run('artifact.list'),{paths:[]});
  await run('artifact.import',{snapshot});
  assert.deepEqual(await run('artifact.read',{path:'home/index.html'}),snapshot.files[0]);
  await run('artifact.preview',{path:'home/index.html',stylePath:'home/page.css'});
  assert.equal(await hash(await run('artifact.frame')),after);
  await fresh.close();
  short=createAgentComputerHost(isolated,{owners,creative:true,ttlMs:100});
  await short.dispatch(a,{actorId:'author',action:'open'});await new Promise(r=>setTimeout(r,250));
  await denied(short.dispatch(a,{actorId:'author',action:'artifact.export'}),'WORKSPACE_EXPIRED');
  await short.close();assert.equal(browser.contexts().length,0);assert.equal(requests,0);
  console.log(JSON.stringify({chromium:browser.version(),first:before,revised:after,restoredIdentical:true,webglMonitorPixels:[[23,77,113],[52,115,83]],requests,remainingContexts:0}));
}finally {try{await Promise.all([host.close(),fresh?.close(),short?.close(),monitor?.close()]);}finally{await browser.close();}}
