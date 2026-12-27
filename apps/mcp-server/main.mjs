import { createServer } from 'node:http';
import { setMaxListeners } from 'node:events';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { toWebRequest } from '@modelcontextprotocol/node';
import { SessionManager } from './SessionManager.js';
import { StudioLiveBridge } from './StudioLiveBridge.js';
import { handleStudioBridgeHttp } from './StudioBridgeHttp.js';
import { registerTools } from './registerTools.js';
import { handleRestrictedAgentMcp } from './AgentMcpCompat.js';
import { TransferStore } from './TransferStore.js';
import { handleTransferHttp } from './TransferHttp.js';
import { handleRevisionStream } from './RevisionStreamHttp.js';
import { MCP_MESSAGE_BYTES } from './TransferLimits.js';
import { createSecurity } from './security.js';
import { actorExtensionBindings } from './ActorExtensionBindings.js';
import { ActorRoleRegistry,registerActorTools } from './ActorRoleRegistry.js';
import { FileAssetRepository } from './FileAssetRepository.js';
import { createCodeExecutor } from './CodeExecutor.js';
import { ProgrammaticAssets } from './ProgrammaticAssets.js';
import { ProgrammaticAssetBuilder } from '../../application/programmatic-assets/ProgrammaticAssetBuilder.js';
import { createHeadlessGLTFLoader } from './HeadlessGLTFLoader.js';
import { installHeadlessAssetIO } from './HeadlessAssetIO.js';
async function closeHttpServer(http,sockets) {
 const closed=new Promise((resolve,reject)=>http.close(error=>error&&error.code!=='ERR_SERVER_NOT_RUNNING'?reject(error):resolve()));
 // Stop accepting work first, then let active requests finish within a bounded window.
 // Node's closeIdleConnections does not cover sockets that have only sent partial headers.
 http.closeIdleConnections?.();
 const timer=setTimeout(()=>{
  http.closeAllConnections?.();
  // A socket with no complete HTTP request may not be in Node's HTTP connection list.
  for(const socket of sockets)socket.destroy();
 },5000);
 try {await closed;} finally {clearTimeout(timer);}
}
export async function startServer({tokens,port=39015,root=path.resolve('.mcp-sessions'),dataRoot=path.resolve('.mcp-assets'),security={},transferOptions={},managerOptions={},studioBridgeOptions={},buildRunner=null,studioOrigins,registerActorExtensions,audioDecisionClient,toolProfile='full',codeExecution={mode:'worker-wasm'}}={}) {
 if(!['full','scene'].includes(toolProfile))throw new Error('INVALID_MCP_TOOL_PROFILE');
 const createAudioTools=audioDecisionClient===undefined?null:(await import('./ActorAudioTools.js')).createActorAudioTools;
 const studioBridge=new StudioLiveBridge(studioBridgeOptions);
 const actorRoles=new ActorRoleRegistry(studioBridge);
 const extension=(registerActorExtensions||createAudioTools)?actorExtensionBindings(actorRoles):null;
 const actorAudio=createAudioTools?.({roles:extension.bindings,client:audioDecisionClient,now:studioBridge.now});
 const configuredTtl = process.env.AGENTSCAPE_MCP_IDLE_TTL_MS;
 if(configuredTtl!==undefined && (!/^\d+$/.test(configuredTtl) || Number(configuredTtl)<1000 || Number(configuredTtl)>86400000))throw new Error('INVALID_IDLE_TTL');
 installHeadlessAssetIO();
 const repository=new FileAssetRepository(dataRoot);
 const runner=buildRunner || createCodeExecutor({...codeExecution,configPath:path.join(dataRoot,'sandbox.json')});
 const assets=new ProgrammaticAssets({repository,runner,builder:new ProgrammaticAssetBuilder({runner,gltfLoader:createHeadlessGLTFLoader()})});
 const hostOptions=managerOptions.hostOptions??{};
 const local=!codeExecution.remote && !hostOptions.codeExecution?.remote &&
   process.env.AGENTSCAPE_PUBLIC_SERVICE!=='1' &&
   (security.hosts??[]).every(host=>['localhost','127.0.0.1'].includes(host));
 const mode=process.env.AGENTSCAPE_ACTION_BUDGET_MODE;
 const fixed=!local || mode==='fixed' || hostOptions.renewableActions===false;
 const renewable=!fixed && (mode==='renewable'||hostOptions.renewableActions===true);
 const authorize=createSecurity(tokens,{...security,rate:security.rate??(local?Infinity:600)});
 const transfers=await new TransferStore(root,transferOptions).initialize();
 const idleTtl=managerOptions.ttlMs??(local && configuredTtl!==undefined?Number(configuredTtl):local?Infinity:900000);
 const manager=new SessionManager({root,repository,...managerOptions,
   ttlMs:idleTtl,
   hostOptions:{codeExecution,sandboxConfig:path.join(dataRoot,'sandbox.json'),...hostOptions,
     renewableActions:renewable,unlimitedActions:!fixed&&!renewable}});
 manager.transfers=transfers;
 const authorizeActor=createSecurity([],{...security,rate:120,resolvePrincipal:token=>actorRoles.authenticate(token)});
 const responseLimit=security.maxBody ?? MCP_MESSAGE_BYTES;
 const connections=new Set();let closing=false,shutdownPromise;
 const streamShutdown=new AbortController();
 setMaxListeners(0,streamShutdown.signal);
 const sockets=new Set();
 const http=createServer(async(req,res)=>{
  let server;
  try {
   if(closing){res.writeHead(503,{Connection:"close"}).end();return;}
   if(await handleStudioBridgeHttp(req,res,studioBridge,{transfers,...(studioOrigins?{origins:studioOrigins}:{})}))return;
   if(await handleTransferHttp(req,res,authorize,transfers))return;
   if(await handleRevisionStream(req,res,authorize,manager,streamShutdown.signal))return;
   if(req.url!=='/mcp' && req.url!=='/agent-mcp' && req.url!=='/actor-mcp') {res.writeHead(404).end();return;}
   const actorRoute=req.url==='/actor-mcp';
   const {owner,body,principal}=await (actorRoute?authorizeActor(req):authorize(req));
   if(req.url==='/agent-mcp'){
     if(req.method!=='POST'){res.writeHead(405).end();return;}
     const answer=await handleRestrictedAgentMcp({body,owner,manager,assets,studioBridge,scope:req.headers['x-agentscape-project']});
     if(answer.body===null){res.writeHead(answer.status).end();return;}
     const payload=JSON.stringify(answer.body);
     if(Buffer.byteLength(payload)>responseLimit)throw Object.assign(new Error('RESPONSE_LIMIT'),{status:413});
     res.writeHead(answer.status,{'content-type':'application/json; charset=utf-8','content-length':Buffer.byteLength(payload)}).end(payload);
     return;
   }
   if(req.method!=='POST') {res.writeHead(405).end();return;}
   // The unified SDK handler supports modern per-request envelopes and legacy initialization.
   const handler=createMcpHandler(()=>{
    server=new McpServer({name:'AgentScape Remote MCP',version:'0.3.0'});
    if(actorRoute){
      registerActorTools(server,actorRoles,principal);
      // Only a trusted startServer caller can install per-grant tools; no wire config.
      if(extension&&!principal.navigationOnly){
       const binding=extension.handle(principal);
       registerActorExtensions?.(server,binding);
       if(actorAudio){
         // Per-request MCP HTTP handlers do not propagate a dropped socket
         // into the tool context; wire the transport lifetime in explicitly.
         const disconnected=new AbortController();
         if(res.destroyed)disconnected.abort();
         else res.once('close',()=>disconnected.abort());
         actorAudio.register(server,binding,disconnected.signal);
       }
      }
    }
    else registerTools(server,manager,owner,assets,studioBridge,{toolProfile,actorRoles});
    connections.add(server);
    return server;
   });
   res.on('close',()=>{connections.delete(server);handler.close().catch(()=>{});});
   const response=await handler.fetch(await toWebRequest(req,body),{parsedBody:body});
   const payload=Buffer.from(await response.arrayBuffer());
   if(payload.length>responseLimit)throw Object.assign(new Error('RESPONSE_LIMIT'),{status:413});
   res.writeHead(response.status,{...Object.fromEntries(response.headers),'Cache-Control':'no-store'});
   res.end(payload);
  } catch(e) {
   if(!res.headersSent){
    const headers=e.status===429&&Number.isSafeInteger(e.retryAfter)?{'Retry-After':String(e.retryAfter)}:{};
    res.writeHead(e.status||500,headers).end(JSON.stringify({error:e.status?'HTTP_REQUEST_REJECTED':'INTERNAL_ERROR'}));
   }
  }
 });
 http.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
 http.requestTimeout=120000; http.headersTimeout=10000;
 try {await new Promise((resolve,reject)=>{http.once('error',reject);http.listen(port,'127.0.0.1',resolve);});}
 catch(e){actorAudio?.close();await manager.dispose();await transfers.close();throw e;}
 return {http,manager,assets,studioBridge,...(extension?{actorBindings:extension.bindings}:{}),...(actorAudio?{actorAudio:Object.freeze({provide:actorAudio.provide,revoke:actorAudio.revoke})}:{}),transfers,port:http.address().port,close(){
  if(shutdownPromise)return shutdownPromise;
  closing=true;
  shutdownPromise=(async()=>{
   const drained=closeHttpServer(http,sockets);
   streamShutdown.abort();
   actorAudio?.close();studioBridge.dispose();
   await drained;
   await assets.close();await manager.dispose();await Promise.all([...connections].map(s=>s.close()));await transfers.close();
  })();
  return shutdownPromise;
 }};
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
 // Deliberately do not load dotenv or the Studio configuration.
 const tokens=JSON.parse(process.env.AGENTSCAPE_MCP_TOKENS||'[]');
 const app=await startServer({tokens,toolProfile:process.env.AGENTSCAPE_MCP_TOOL_PROFILE,dataRoot:process.env.AGENTSCAPE_MCP_DATA_ROOT || path.resolve('.mcp-assets'),codeExecution:{mode:process.env.AGENTSCAPE_CODE_EXECUTION || 'worker-wasm',authorized:process.env.AGENTSCAPE_TRUSTED_CODE==='1',remote:process.env.AGENTSCAPE_PUBLIC_SERVICE==='1'}});
 console.log(`AgentScape Remote MCP: http://127.0.0.1:${app.port}/mcp`);
 for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>app.close().then(()=>process.exit(0)));
}
