// Standalone consumer: deny framework imports, then use the real HTTP host and MCP.
import {register} from 'node:module';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

register('data:text/javascript,'+encodeURIComponent(`export function resolve(id,ctx,next){
  if(id.startsWith('@earendil-works/pi-')||id.startsWith('@deepseek-ai/'))throw Error('Framework imported: '+id);
  return next(id,ctx);
}`));
const {startLocalAgentStack}=await import('../../../apps/agent-host/local-stack.mjs');
const root=await mkdtemp(path.join(tmpdir(),'third-agent-'));
let stack;
try{
  stack=await startLocalAgentStack({mcpPort:0,agentPort:0,env:{AGENTSCAPE_MCP_DATA_ROOT:root},
    adapters:[{id:'external-observer',label:'External observer',async run({tools}){
      const tool=tools.find(t=>t.name==='scene_observe');
      const result=await tool.execute('observe-current',{});
      assert.match(result.content[0].text,/consumer-object/);
      return {usage:{modelCalls:0,privateMetadata:'not public'},verified:true};
    }}]});
  const {worldSessionId,studioToken}=stack.mcp.studioBridge.registerAuto(randomUUID(),'consumer-world');
  const url='http://127.0.0.1:'+stack.host.server.address().port;
  const headers={origin:'http://localhost:5173','content-type':'application/json'};
  const catalog=await (await fetch(url+'/health',{headers})).json();
  assert.deepEqual(catalog.backends,{pi:false,dsh:false,'external-observer':true});
  const run=fetch(url+'/run',{method:'POST',headers,body:JSON.stringify({
    runId:'external_test_001',backend:'external-observer',prompt:'Observe the current world'
  })});
  const {request}=await stack.mcp.studioBridge.poll(worldSessionId,studioToken);
  assert.equal(request.method,'observe');
  await stack.mcp.studioBridge.reply(worldSessionId,studioToken,{requestId:request.requestId,
    result:{objects:[{id:'consumer-object'}]}});
  const output=await (await run).json();
  assert.equal(output.taskStatus,'no-mutation');assert.equal(output.verified,false);
  assert.equal(output.execution[0].tool,'scene_observe');assert.equal(output.worldSessionId,worldSessionId);
  assert.deepEqual(output.usage,{modelCalls:0});
  console.log('third-party adapter observed via restricted MCP');
}finally{await stack?.close();await rm(root,{recursive:true,force:true});}
