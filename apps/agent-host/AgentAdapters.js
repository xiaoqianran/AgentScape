import { connectStudioMcp } from './McpWorldTools.js';
import { executionRecord } from './AgentExecution.js';
import {backendInstalled} from './backends/installed.mjs';

// Only the host process constructs this registry. No request can install code.
export function createAgentAdapters({config,backends,adapters=[]}) {
  const registry=new Map();
  const add=(id,label,available,run,pinSession=false)=>{
    registry.set(id,{id,label,available:Boolean(available),run,pinSession});
  };
  const builtin=backends ?? {
    pi:backendInstalled('pi') ? async args=>(await import('./PiAgentBackend.js')).runPiAgent(args) : undefined,
    dsh:backendInstalled('dsh') ? async args=>(await import('./DshAgentBackend.js')).runDshAgent(args) : undefined
  };
  add('pi','Pi',typeof builtin.pi==='function'&&config.baseUrl&&config.apiKey&&config.modelId&&config.mcpToken,builtin.pi);
  add('dsh','DSH',typeof builtin.dsh==='function'&&config.dshPatch&&config.dshProvider&&config.dshModel&&config.mcpToken,builtin.dsh,true);
  for(const descriptor of adapters){
    const {id,label,run,isAvailable}=descriptor ?? {};
    if(typeof id!=='string'||!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id)||id.length>64||
       ['legacy','constructor','prototype'].includes(id)||registry.has(id)||
       typeof label!=='string'||!label.trim()||label.length>80||/[\x00-\x1f\x7f]/.test(label)||
       typeof run!=='function'||(isAvailable!==undefined&&typeof isAvailable!=='function'))
      throw new TypeError('AGENT_ADAPTER_INVALID');
    const available=typeof config.mcpToken==='string'&&config.mcpToken.length>=32&&
      (isAvailable===undefined||isAvailable()===true);
    add(id,label.trim(),available,args=>runRegisteredAdapter({id,run},args),true);
  }
  return registry;
}

// Trusted plugin code runs in Node, not in a sandbox. The framework's *model*
// receives only the tools chosen by the plugin from this restricted connection.
export async function runRegisteredAdapter({id,run},{prompt,configuration,projectScope,
  expectedWorldSessionId,emit,signal},connect=connectStudioMcp) {
  const connection=await connect({url:configuration.mcpUrl,token:configuration.mcpToken,signal,projectScope});
  let open=true,pending=null;
  const execution=[];
  try{
    if(!expectedWorldSessionId||connection.worldSessionId!==expectedWorldSessionId)
      throw Object.assign(new Error('WORLD_SESSION_CHANGED'),{code:'WORLD_SESSION_CHANGED'});
    signal.throwIfAborted();
    const tools=connection.tools.map(({name,label,description,parameters,execute})=>({
      name,label,description,parameters,
      async execute(callId,params){
        signal.throwIfAborted();
        if(!open||pending)throw new Error('AGENT_TOOL_NOT_AVAILABLE');
        if(typeof callId!=='string'||!callId.length||callId.length>128)throw new Error('INVALID_TOOL_CALL_ID');
        // Keep the receipt independent of subsequent edits to the plugin's arguments.
        const args=structuredClone(params);
        emit({type:'tool.start',tool:name,toolCallId:callId});
        pending=(async()=>{
          let result,error;
          try{return result=await execute(callId,args,signal);}
          catch(cause){error=cause;throw cause;}
          finally{
            const entry=executionRecord({name,callId,args,result,isError:Boolean(error)||result?.isError});
            execution.push(entry);
            emit({type:'tool.end',tool:name,toolCallId:callId,failed:entry.outcome.state==='failed'});
          }
        })();
        try{return await pending;}finally{pending=null;}
      }
    }));
    emit({type:'run.started',backend:id,worldSessionId:connection.worldSessionId});
    let result,error;
    try{result=await run({prompt,tools,signal});}
    catch{error='AGENT_ADAPTER_FAILED';} // Preserve receipts if the framework stops after a write.
    // Ignore plugin-provided execution, world IDs, verification and completion.
    // Usage is consumed by AgentHost's allowlist; no private config or provider
    // result is exposed via the HTTP response.
    return {worldSessionId:connection.worldSessionId,execution,...(error?{error}:{}),
      ...(typeof result?.message==='string'?{message:result.message.slice(0,8192)}:{}),finishReason:
      ['stop','length','error','failed','cancelled','interrupted','aborted'].includes(result?.finishReason)
        ? result.finishReason : null,usage:result?.usage};
  } finally {
    open=false;
    if(pending)await pending.catch(()=>{}); // Its failure is already in execution.
    await connection.close();
  }
}
