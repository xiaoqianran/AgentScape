// Verify installed capability via the actual loopback Host with synthetic
// config; no model calls, tool mutations or network credentials.
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createAgentHost} from '../apps/agent-host/AgentHost.mjs';
const root=new URL('../',import.meta.url);
const lock=JSON.parse(readFileSync(new URL('package-lock.json',root),'utf8'));
assert(!Object.keys(lock.packages).some(name=>/node_modules\/(?:@deepseek-ai\/|@earendil-works\/pi-)/.test(name)),
  'Provider SDKs must stay out of the root lock');
assert(!existsSync(new URL('node_modules/@deepseek-ai/dsh/package.json',root)));
assert(!existsSync(new URL('node_modules/@earendil-works/pi-agent-core/package.json',root)));
const ids=['pi','dsh'],enabled=process.argv.slice(2);
assert(enabled.every(id=>ids.includes(id))&&new Set(enabled).size===enabled.length);
const config={baseUrl:'http://127.0.0.1:1/v1',apiKey:'fixture-only',modelId:'fixture',
  mcpToken:'x'.repeat(32),dshPatch:'fixture-only',dshProvider:'fixture',dshModel:'fixture'};
const host=createAgentHost({config,port:0});
try{
  const {port}=await host.listen(),url='http://127.0.0.1:'+port,origin='http://127.0.0.1:5174';
  const health=await fetch(url+'/health',{headers:{origin}});
  assert.equal(health.status,200);
  const {backends,adapters}=await health.json();
  assert.deepEqual(backends,Object.fromEntries(ids.map(id=>[id,enabled.includes(id)])));
  assert.deepEqual(adapters.map(({id,available})=>[id,available]),ids.map(id=>[id,enabled.includes(id)]));
  for(const id of ids.filter(id=>!enabled.includes(id))){
    const res=await fetch(url+'/run',{method:'POST',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({runId:'fixture_backend_'+id,backend:id,prompt:'observe'})});
    assert.equal(res.status,503);
    assert.equal((await res.json()).code,'AGENT_BACKEND_UNCONFIGURED');
  }
  console.log('Verified actual Host backend availability:',backends);
}finally{await host.close();}
