import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chromium} from '@playwright/test';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startStudioMcp} from './mcp-studio.mjs';

const root=await mkdtemp(path.join(tmpdir(),'starbay-mcp-'));
const token=randomBytes(32).toString('hex');
const publishToken=randomBytes(32).toString('hex');
const dir=path.join(root,'repository');
const repositoryEnv={AGENTSCAPE_WORLD_REPOSITORY_DIR:dir,AGENTSCAPE_WORLD_REPOSITORY_TOKEN:publishToken};
const client=new Client({name:'starbay-local',version:'1'});
let app,browser,worldSessionId;
const exportFiles=process.argv.includes('--export');
const timings=[];
async function capture(revision){
  const result=await client.callTool({name:'scene_capture',arguments:{
    worldSessionId,operation:'capture',expectedRevision:revision,imageMode:'mcp',maxWidth:900,maxHeight:650
  }});
  const image=result.content.find(item=>item.type==='image');
  assert.ok(image?.data,'Expected MCP screenshot');
  return Buffer.from(image.data,'base64');
}
async function call(name,args={}){
  const started=performance.now();
  const response=await client.callTool({name,arguments:{...worldSessionId && {worldSessionId},...args}});
  const ms=Math.round(performance.now()-started);
  timings.push({name,operation:args.operation,ms});
  console.log(name,args.operation||'',ms,'ms');
  if(response.isError)throw Error(response.content[0].text.slice(0,240));
  return JSON.parse(response.content[0].text);
}
try {
  const folder=new URL('../MCP-StarBay/',import.meta.url);
  const project={name:'水上世界 · 星盘湾 MCP',source:await readFile(new URL('StarBay.js',folder),'utf8')};
  app=await startStudioMcp({tokens:[{identity:'starbay-test',token}],port:5195,mcpPort:0,root,dataRoot:path.join(root,'assets'),repositoryEnv});
  console.log(app.studioUrl);
  const denied=await fetch(new URL('/studio-bridge/auto-register',app.endpoint),{method:'OPTIONS',headers:{origin:'http://localhost:5196'}});
  assert.equal(denied.status,403);
  await client.connect(new StreamableHTTPClientTransport(new URL(app.endpoint),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
  browser=await chromium.launch({args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1152,height:780}});
  page.on('pageerror',error=>console.error(error.message.slice(0,140)));
  await page.goto(app.studioUrl,{waitUntil:'domcontentloaded',timeout:90000});
  await page.waitForSelector('#runtime-status[data-state=ready]',{state:'attached',timeout:90000});
  for(let i=0;i<20&&!worldSessionId;i++){
    worldSessionId=(await call('studio_sessions_list')).worlds.find(w=>w.connected)?.worldSessionId;
    if(!worldSessionId)await page.waitForTimeout(350);
  }
  assert.ok(worldSessionId,'Studio did not connect');
  const draft=await call('studio_project',{operation:'read'});
  assert.equal(draft.sharedStatus,'ready');
  const created=await call('studio_project',{operation:'create',name:project.name,expectedRevision:draft.revision});
  const written=await call('studio_files',{operation:'write',source:project.source,expectedRevision:created.revision});
  const run=await call('studio_project',{operation:'run',expectedRevision:written.revision});
  assert.equal(run.observation.project.total,3);
  const before=await capture(run.revision);
  const targets=['dial','lamps','sail'];
  for(const target of targets){
    const action=await call('scene_interact',{requestId:randomUUID(),interaction:{action:'invoke',target,name:'switch',args:{enabled:false}}});
    const job=await call('scene_job',{jobId:action.id});
    assert.equal(job.result.verification.status,'verified');
  }
  const criteria=targets.map(targetId=>({id:targetId,kind:'state-equals',targetId,stateKey:'enabled',value:false}));
  const verify=async()=>{
    const {verification}=await call('scene_verify',{criteria});
    assert.equal(verification.status,'verified');
    return verification.evidence;
  };
  await verify();
  const saved=await call('studio_project',{operation:'save',expectedRevision:run.revision});
  assert.equal(saved.value.source,project.source);
  await call('studio_project',{operation:'close',expectedRevision:run.revision});
  const opened=await call('studio_project',{operation:'open',id:created.id,expectedRevision:run.revision});
  const reopened=await call('studio_project',{operation:'run',expectedRevision:opened.revision});
  assert.notEqual(reopened.runtimeId,run.runtimeId);
  const evidence=await verify();
  const after=await capture(reopened.revision);
  const url=app.origin+'/api/studio/worlds/'+created.id;
  const publish=()=>fetch(url,{method:'PUT',headers:{'content-type':'application/json',authorization:'Bearer '+publishToken},
    body:JSON.stringify({kind:'code-project',baseVersion:null,content:saved.value})});
  const receipt=await publish();
  assert.equal(receipt.status,200,await receipt.text());
  assert.equal((await publish()).status,409);
  const remote=await (await fetch(url)).json();
  assert.equal(remote.content.source,project.source);
  assert.deepEqual(remote.content.state,saved.value.state);
  await browser.close();
  browser=undefined;
  await client.close();
  await app.close();
  app=undefined;
  app=await startStudioMcp({tokens:[{identity:'starbay-test',token}],port:5195,mcpPort:0,root,dataRoot:path.join(root,'assets'),repositoryEnv});
  const persisted=await fetch(app.origin+'/api/studio/worlds/'+created.id);
  assert.equal(persisted.status,200);
  assert.deepEqual((await persisted.json()).content,remote.content);
  console.log('PASS: full project recovered after Studio and MCP restart');
  if(exportFiles){
    const files={'StarBay.json':JSON.stringify(saved.value),'verification.json':JSON.stringify(evidence,null,2),
      'before.jpg':before,'reopened.jpg':after,'timings.json':JSON.stringify(timings,null,2)};
    for(const [name,content] of Object.entries(files))await writeFile(new URL(name,folder),content);
  }
  console.log('PASS: isolated repository round trip and stale write rejection');
} finally {
  await browser?.close();
  await client.close();
  await app?.close();
  await rm(root,{recursive:true,force:true});
}
