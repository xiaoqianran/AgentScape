// Same fixture, MCP client and harness for both revisions; BENCH_ROOT selects the runtime.
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir,cpus} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';

const base=resolve(process.env.BENCH_ROOT||'.'),root=await mkdtemp(join(tmpdir(),'observe-page-'));
const {startServer}=await import(pathToFileURL(join(base,'apps/mcp-server/main.mjs')));
const token=randomBytes(32).toString('hex'),identity='local-bench';
const app=await startServer({tokens:[{identity,token}],port:0,root,dataRoot:join(root,'assets'),codeExecution:{mode:'disabled'}});
const client=new Client({name:'page-benchmark',version:'1'}),rows=[];
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const call=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError,r.content[0]?.text);return JSON.parse(r.content[0].text);};
const median=v=>v.sort((a,b)=>a-b)[Math.floor(v.length/2)];
async function sample(fn,reps) {
  for(let i=0;i<3;i++)await fn();
  const times=[];
  for(let i=0;i<9;i++){const t=performance.now();for(let j=0;j<reps;j++)await fn();times.push((performance.now()-t)/reps);}
  return median(times);
}
try{
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
  const {worldSessionId}=await call('session_create',{});
  const host=app.manager.get(identity,worldSessionId).host;
  for(const total of [4,16,64]){
    while(host.world.store.size<total){
      const i=host.world.store.size;
      // Build ordinary managed objects through the runtime; never exceed the default host cap.
      assert.ok(i<host.maxObjects);
      await host.world.spawn('cup',{id:'sample-'+i,position:[(i%8)*.65,.5,Math.floor(i/8)*.65]});
    }
    for(const [offset,limit] of [[0,1],[0,50],[total-1,1],[total,25]]){
      const args={worldSessionId,offset,limit},page=host.observe(offset,limit);
      const http=()=>call('world_observe',args), unwrap=({worldSessionId:_,execution:__,...v})=>v;
      assert.deepEqual(unwrap(await http()),page);
      const hostMs=await sample(()=>host.observe(offset,limit),6),httpMs=await sample(http,2);
      assert.deepEqual(unwrap(await http()),page);
      rows.push({total,offset,limit,length:page.objects.length,nextOffset:page.nextOffset,relations:page.relations.length,digest:digest(page),hostMs,httpMs});
    }
  }
  console.log('MEASURE '+JSON.stringify({sha:execFileSync('git',['rev-parse','HEAD'],{cwd:base,encoding:'utf8'}).trim(),cpu:cpus()[0].model,node:process.version,rows}));
}finally{await client.close();await app.close();await rm(root,{recursive:true,force:true});}
