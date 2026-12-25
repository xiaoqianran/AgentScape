// Load the optional example from a separate physical package installation.
import assert from 'node:assert/strict';
import {copyFile,mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {startLocalAgentStack} from '../apps/agent-host/local-stack.mjs';

if(!process.argv[2]) throw new Error('Pass the independent LangGraph npm install directory');
const root=await realpath(process.argv[2]), repo=await realpath(fileURLToPath(new URL('../',import.meta.url)));
assert.ok(root!==repo && !root.startsWith(repo+sep),'External consumer required');
const installed=await realpath(join(root,'node_modules/@langchain/langgraph'));
assert.ok(installed.startsWith(root+sep),'Physical LangGraph install required');
const version=JSON.parse(await readFile(join(installed,'package.json'),'utf8')).version;
const data=await mkdtemp(join(tmpdir(),'agentscape-observer-'));
const fixture=await mkdtemp(join(root,'observer-'));
let stack;
try{
  const file=join(fixture,'observer.mjs');
  await copyFile(new URL('../examples/agent-frameworks/langgraph/observer.mjs',import.meta.url),file);
  const {observer}=await import(pathToFileURL(file));
  let observed;
  stack=await startLocalAgentStack({mcpPort:0,agentPort:0,env:{AGENTSCAPE_MCP_DATA_ROOT:data},
    adapters:[{...observer,async run(args){observed=await observer.run(args);return observed;}}]});
  const {worldSessionId,studioToken}=stack.mcp.studioBridge.registerAuto(randomUUID(),'observer-world');
  const url='http://127.0.0.1:'+stack.host.server.address().port;
  const headers={origin:'http://localhost:5173','content-type':'application/json'};
  const cap=await (await fetch(url+'/health',{headers})).json();
  assert.deepEqual(cap.backends,{pi:false,dsh:false,'langgraph-observer':true});
  const run=fetch(url+'/run',{method:'POST',headers,signal:AbortSignal.timeout(20000),
    body:JSON.stringify({runId:'langgraph_observer_001',backend:observer.id,prompt:'Observe the current world'})});
  const {request}=await stack.mcp.studioBridge.poll(worldSessionId,studioToken);
  assert.equal(request.method,'observe');
  await stack.mcp.studioBridge.reply(worldSessionId,studioToken,{requestId:request.requestId,
    result:{objects:[{id:'weather-board'}]}});
  const response=await run; assert.equal(response.status,200);
  const report=await response.json();
  assert.match(observed.message,/weather-board/);
  assert.equal(report.worldSessionId,worldSessionId); assert.equal(report.taskStatus,'no-mutation');
  assert.equal(report.verified,false); assert.equal(report.execution.length,1);
  assert.equal(report.execution[0].tool,'scene_observe'); assert.deepEqual(report.usage,{modelCalls:0});
  console.log(JSON.stringify({langgraph:version,backend:observer.id,tool:'scene_observe',
    taskStatus:report.taskStatus,worldMutation:false,modelCalls:0,fixture:'Studio bridge replies with weather-board'}));
} finally {await stack?.close(); await rm(data,{recursive:true,force:true}); await rm(fixture,{recursive:true,force:true});}
