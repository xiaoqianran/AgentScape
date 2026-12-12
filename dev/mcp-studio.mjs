import {createServer} from 'vite';
import {pathToFileURL} from 'node:url';
import {startServer} from '../apps/mcp-server/main.mjs';
import {worldRepositoryPlugin} from './worldRepositoryPlugin.js';
import {capabilityDevPlugin} from './capabilityDevPlugin.js';

export async function startStudioMcp({tokens,port=5173,mcpPort=39015,root,dataRoot,repositoryEnv=process.env}={}) {
  if (!Array.isArray(tokens) || !tokens.length) throw new Error('Set AGENTSCAPE_MCP_TOKENS before starting Studio MCP');
  for (const n of [port,mcpPort]) if(!Number.isInteger(n)||n<0||n>65535)throw new Error('Invalid listening port');
  const vite=await createServer({
    // Studio-only entry. Register both JSON APIs before Vite's SPA fallback.
    configFile:false,envDir:false,
    plugins:[worldRepositoryPlugin(repositoryEnv),capabilityDevPlugin()],
    server:{host:'127.0.0.1',port,strictPort:false,watch:null},
    optimizeDeps:{entries:['index.html']},
    cacheDir:root ? root+'/vite' : 'node_modules/.vite-studio-mcp'
  });
  let mcp;
  async function close(){
    try {await mcp?.close();} finally {await vite.close();}
  }
  try {
    await vite.listen();
    const origin='http://127.0.0.1:'+vite.httpServer.address().port;
    // Bind only the actual listener. Never trust a range of local origins.
    mcp=await startServer({tokens,port:mcpPort,root,dataRoot,studioOrigins:[origin]});
    return {origin,studioUrl:origin+'/studio/?page=world&world=woodland-workshop&mcpPort='+mcp.port,
      endpoint:'http://127.0.0.1:'+mcp.port+'/mcp',close};
  } catch(error){await close();throw error;}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const app=await startStudioMcp({tokens:JSON.parse(process.env.AGENTSCAPE_MCP_TOKENS||'[]'),
    port:Number(process.env.AGENTSCAPE_STUDIO_PORT||5173),mcpPort:Number(process.env.AGENTSCAPE_MCP_PORT||39015),
    dataRoot:process.env.AGENTSCAPE_MCP_DATA_ROOT});
  console.log('Studio',app.studioUrl,'\nMCP',app.endpoint);
  let stopping=false;
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{
    if(stopping)return;
    stopping=true;
    await app.close();
  });
}
