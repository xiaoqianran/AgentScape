import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {McpClient,StreamableHttpTransport} from '@earendil-works/pi-mcp';
import {startServer} from '../mcp-server/main.mjs';
import {runPiAgent} from './PiAgentBackend.js';
import {getConfig,loadPrivateEnv} from './AgentHost.mjs';
import {bindWorldTools} from './McpWorldTools.js';

loadPrivateEnv('.env.local');
const configuration=getConfig(process.env);
if(!configuration.apiKey||!configuration.baseUrl||!configuration.modelId)throw Error('PI_MODEL_CONFIGURATION_REQUIRED');
const root=await mkdtemp(path.join(tmpdir(),'agentscape-probe-'));
const token=randomBytes(32).toString('hex');
const app=await startServer({port:0,root,dataRoot:path.join(root,'assets'),tokens:[{identity:'probe',token}],toolProfile:'scene'});
const client=new McpClient({name:'private-probe',version:'1'});
const controller=new AbortController();
const timer=setTimeout(()=>controller.abort(),180000);
try{
  await client.connect(new StreamableHttpTransport({url:'http://127.0.0.1:'+app.port+'/mcp',headers:{authorization:'Bearer '+token}}));
  const read=async(name,args)=>JSON.parse((await client.callTool(name,args)).content[0].text);
  const {worldSessionId}=await read('session_create',{});
  if(!worldSessionId)throw Error('NO_SESSION');
  const names=['scene_observe','scene_interact','scene_job','scene_verify'];
  const tools=(await client.listTools()).filter(t=>names.includes(t.name));
  // Offline sessions cannot provide native Studio canvas snapshots.
  for(const tool of tools)if(tool.name==='scene_verify')delete tool.inputSchema.properties.snapshot;
  const connection=bindWorldTools(client,{worldSessionId},tools);
  const trace=[];
  const jobs=new Map();
  const completed=new Set();
  for(const tool of connection.tools){
    const execute=tool.execute;
    tool.execute=async(...args)=>{
      if(trace.length>=18){controller.abort();throw Error('CALL_LIMIT')}
      const row={tool:tool.name,ok:false};
      trace.push(row);
      try{
        const result=await execute(...args);
        const payload=JSON.parse(result.content.find(block=>block.type==='text').text);
        row.status=payload.status;
        if(tool.name==='scene_interact'){
          const {action,target,actor}=args[1].interaction;
          if(actor==='agent_01')jobs.set(payload.id,action+'@'+target);
          row.action=action;
        }
        if(tool.name==='scene_job'){
          row.verified=payload.result?.verification?.status==='verified';
          if(row.verified&&payload.status==='succeeded')completed.add(jobs.get(args[1].jobId));
        }
        if(tool.name==='scene_verify')row.verified=payload.verification?.status==='verified';
        row.ok=true;
        return result;
      }catch(error){
        row.error=error.message.match(/[A-Z][A-Z_]{4,}/)?.[0]||'TOOL_ERROR';
        throw error;
      }finally{console.log(JSON.stringify(row))}
    };
  }
  const before=await read('scene_observe',{worldSessionId});
  const served=s=>s.relations.some(r=>r.subject==='cup_01'&&r.predicate==='ON'&&r.object==='table_01');
  const result=await runPiAgent({configuration,signal:controller.signal,
    prompt:'In this isolated headless world, have agent_01 open cabinet_01 and deliver cup_01 to table_01. Use scene_observe with {} once. Never issue navigate. The runtime handles all walking automatically for open, pickup and place. Check each returned id using scene_job. Stop immediately after one successful scene_verify for the final relation (kind relation-exists, subject cup_01, predicate ON, object table_01). No snapshot. Do not repeat successful actions.',
    mcpConnector:async()=>({...connection,close:async()=>{}})});
  const after=await read('scene_observe',{worldSessionId});
  const delivered=!served(before)&&served(after);
  const verified=trace.some(row=>row.tool==='scene_verify'&&row.verified)&&['open@cabinet_01','pickup@cup_01','place@table_01'].every(key=>completed.has(key));
  console.log(JSON.stringify({verified,model:configuration.modelId,usage:result.usage,finish:result.finishReason,error:!!result.error,delivered}));
  if(!delivered||!verified||result.error||result.retryLimit||controller.signal.aborted)process.exitCode=1;
}finally{
  clearTimeout(timer);
  await client.close();
  await app.close();
  await rm(root,{recursive:true,force:true});
}
