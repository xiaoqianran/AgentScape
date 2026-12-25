#!/usr/bin/env node
import {startSceneServer} from './index.js';
const tokens=JSON.parse(process.env.AGENTSCAPE_MCP_TOKENS || '[]');
const port=Number(process.env.AGENTSCAPE_MCP_PORT ?? 39015);
if(!Number.isInteger(port)||port<0||port>65535)throw Error('INVALID_MCP_PORT');
const app=await startSceneServer({tokens,port,root:process.env.AGENTSCAPE_MCP_ROOT,dataRoot:process.env.AGENTSCAPE_MCP_DATA_ROOT});
console.log('AgentScape Scene MCP: http://127.0.0.1:'+app.port+'/mcp');
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>app.close().catch(error=>{console.error(error);process.exitCode=1;}));
