import {Client} from '@modelcontextprotocol/client';
import {InMemoryTransport,McpServer} from '@modelcontextprotocol/server';
import {fromJSONSchema} from 'zod/v4';

// A trusted framework gets one MCP tool for this run. No listening port, token or owner/world operations.
export async function runHomeDraft(adapter,creative,prompt,signal){
  const {name,description,inputSchema}=creative.definition;
  const server=new McpServer({name:'home-draft',version:'1'});
  const client=new Client({name:'home-author',version:'1'});
  const [serverEnd,clientEnd]=InMemoryTransport.createLinkedPair();
  let active=true,pending;
  server.registerTool(name,{description,inputSchema:fromJSONSchema(inputSchema)},async input=>{
    if(!active||signal.aborted||pending)throw Error('DRAFT_UNAVAILABLE');
    pending=creative.execute(input,{signal});
    try{const result=await pending;return {content:result?.type==='image'?[result]:[{type:'text',text:JSON.stringify(result)}]};}
    finally{pending=null;}
  });
  try{
    await server.connect(serverEnd);await client.connect(clientEnd,{signal});
    const catalog=await client.listTools(undefined,{signal});
    const tools=catalog.tools.map(({name,description,inputSchema:parameters})=>({name,label:name,description,parameters,
      async execute(_id,args){if(!active||signal.aborted)throw Error('DRAFT_UNAVAILABLE');
        const r=await client.callTool({name,arguments:args},undefined,{signal});
        if(r.isError)throw Error('DRAFT_ACTION_FAILED');return {content:r.content};}}));
    let cancel;const stopped=new Promise((_,reject)=>{cancel=()=>reject(new Error('DRAFT_CANCELLED'));});
    signal.addEventListener('abort',cancel,{once:true});
    try{signal.throwIfAborted();await Promise.race([stopped,adapter.run({prompt,tools,signal})]);}
    finally{signal.removeEventListener('abort',cancel);}
  }finally{
    active=false;if(pending)await pending.catch(()=>{});
    await Promise.allSettled([client.close(),server.close()]);
  }
}
