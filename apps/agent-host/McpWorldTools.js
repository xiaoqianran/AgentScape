import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { AGENT_STUDIO_MCP_TOOLS } from '../../application/agent/StudioMcpAllowlist.js';
import { STUDIO_PROJECT_TOOLS, STUDIO_PROJECT_TOOL_SET, projectToolMutates } from '../../application/agent/StudioProjectTools.js';

// Deliberately expose only audited Studio tools, never Shell or arbitrary authoring.
export const STUDIO_TOOL_NAMES = AGENT_STUDIO_MCP_TOOLS.filter(name => !['session_attach','studio_session_status'].includes(name));
const WORLD_TOOLS = new Set(['scene_perception','scene_prefab','scene_npc','scene_keyframes','scene_observe','scene_verify','scene_navigation','scene_add_model','scene_apply','scene_history','scene_interact','scene_job','scene_cancel',...STUDIO_PROJECT_TOOLS]);


WORLD_TOOLS.add('scene_commerce');
export function changesWorld(name, args = {}) {
  if(name==='scene_commerce')return args.request?.operation!=='status';
  if (STUDIO_PROJECT_TOOL_SET.has(name)) return projectToolMutates(name,args);
  const operation=args.request?.operation;
  if(name==='scene_prefab')return operation==='instantiate';
  if(name==='scene_keyframes')return operation!=='status';
  if(name==='scene_npc')return !['status','catalog','preview','repair-context','preview-repair','replay'].includes(operation);
  if (name === 'scene_history') return ['undo','redo'].includes(args.operation);
  if (name === 'scene_add_model') return (args.mode || 'add') === 'add';
  return ['scene_apply','scene_interact','scene_cancel'].includes(name);
}

// The restricted Studio server returns text and image blocks. Never dereference
// content links or expose transport metadata to a framework.
function modelContent(result) {
  const content=[];
  for(const block of result.content??[]){
    if(block.type==='text')content.push({type:'text',text:block.text});
    else if(block.type==='image')content.push({type:'image',data:block.data,mimeType:block.mimeType});
    else if(block.type==='resource'&&typeof block.resource?.text==='string')content.push({type:'text',text:block.resource.text});
    else if(block.type==='resource'&&block.resource?.mimeType?.startsWith('image/'))
      content.push({type:'image',mimeType:block.resource.mimeType,data:block.resource.blob});
    else if(block.type==='resource_link')content.push({type:'text',text:block.name+': '+block.uri});
    else content.push({type:'text',text:'['+block.type+' content omitted]'});
  }
  if(!content.length&&result.structuredContent!==undefined)content.push({type:'text',text:JSON.stringify(result.structuredContent)});
  return content;
}

export async function connectStudioMcp({url='http://127.0.0.1:39015/agent-mcp',token,signal,projectScope}={}) {
  if (!token || token.length < 32) throw Object.assign(new Error('AGENTSCAPE_MCP_TOKEN_REQUIRED'),{code:'AGENTSCAPE_MCP_TOKEN_REQUIRED'});
  const address=new URL(url);
  if (address.protocol!=='http:' || !['127.0.0.1','localhost'].includes(address.hostname) || address.pathname!=='/agent-mcp' || address.username || address.password || address.search || address.hash)
    throw new Error('AGENTSCAPE_MCP_LOCAL_ONLY');
  const client=new Client({name:'agentscape-agent-host',version:'0.1.0'});
  const transport=new StreamableHTTPClientTransport(address,{requestInit:{redirect:'error',headers:{
    authorization:'Bearer '+token,...(projectScope?{'x-agentscape-project':projectScope}:{})}}});
  const callTool=(name,args,options)=>client.callTool({name,arguments:args},undefined,options);
  try {
    await client.connect(transport,{signal});
    const session=await callTool('session_attach',{}, {signal});
    if (session.isError) throw new Error('STUDIO_NOT_CONNECTED');
    const state=JSON.parse(session.content.find(item=>item.type==='text')?.text||'{}');
    if (!state.connected || !state.worldSessionId) throw new Error('STUDIO_NOT_CONNECTED');
    const allowed=[],seen=new Set();
    let cursor;
    do {
      const page=await client.listTools({cursor},{signal});
      allowed.push(...page.tools.filter(item=>STUDIO_TOOL_NAMES.includes(item.name)));
      cursor=page.nextCursor;
      if(cursor&&(seen.has(cursor)||seen.size>=100))throw new Error('INVALID_TOOL_CATALOG');
      if(cursor)seen.add(cursor);
    } while(cursor);
    return bindWorldTools({callTool,close:()=>client.close()},state,allowed);
  } catch(error) {await client.close();throw error;}
}

export function bindWorldTools(client,state,allowed) {
    const mutations=[];
    const requestIds=new Map();
    const tools=allowed.map(item=>{
      const properties={...item.inputSchema.properties};
      const bindWorld=WORLD_TOOLS.has(item.name) && 'worldSessionId' in properties;
      const bindRequest='requestId' in properties;
      if(bindWorld)delete properties.worldSessionId;
      if(bindRequest)delete properties.requestId;
      return {
        name:item.name,
        label:item.title || item.name,
        description:item.description || item.name,
        parameters:{...item.inputSchema,type:'object',properties,
          required:(item.inputSchema.required || []).filter(key=>Object.hasOwn(properties,key))},
        executionMode:'sequential',
        execute:async(callId,params,toolSignal)=>{
          const inputs={...params};
          if(bindWorld)inputs.worldSessionId=state.worldSessionId;
          if(bindRequest)delete inputs.requestId;
          if(bindRequest && !(item.name==='scene_prefab' && inputs.request?.operation==='capture')){
            if(!requestIds.has(callId))requestIds.set(callId,crypto.randomUUID());
            inputs.requestId=requestIds.get(callId);
          }
          const result=await client.callTool(item.name,inputs,{signal:toolSignal});
          if(result.isError)throw new Error(modelContent(result).filter(x=>x.type==='text').map(x=>x.text).join(' ').slice(0,500));
          const content=modelContent(result);
          const payload=JSON.parse(content.find(block=>block.type==='text').text);
          if (item.name !== 'scene_job' && payload?.mutation !== 'partial' && (['failed','rejected','interrupted'].includes(payload?.status) || payload?.state==='failed')) {
            throw new Error(JSON.stringify({code:payload.error || payload.code || 'TOOL_FAILED',
              diagnostics:payload.diagnostics}).slice(0,500));
          }
          if(changesWorld(item.name,inputs))mutations.push({tool:item.name,requestId:inputs.requestId||null});
          return {content,details:{tool:item.name,worldSessionId:state.worldSessionId,operationId:inputs.requestId || callId}};
        }
      };
    });
    return {client,tools,mutations,worldSessionId:state.worldSessionId,close:()=>client.close()};
}
