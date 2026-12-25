const HOST_URL='http://127.0.0.1:8789';
const isLocal=()=>['localhost','127.0.0.1'].includes(globalThis.location?.hostname);
const fail=code=>Object.assign(new Error(code),{code});

// An explicit adapter catalog, including an empty one, is authoritative.
export function readAgentAdapters(health={}) {
  if (!Object.hasOwn(health,'adapters')) return [['pi','Pi'],['dsh','DSH']].map(([id,label])=>({
    id,label,available:health.backends?.[id]===true
  }));
  const adapters=new Map();
  for(const item of Array.isArray(health.adapters)?health.adapters:[]) {
    const {id,label,available}=item || {};
    if(typeof id!=='string' || id.length>64 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) ||
      ['legacy','constructor','prototype'].includes(id) || typeof label!=='string' || !label.trim() ||
      label.length>80 || /[\x00-\x1f\x7f]/.test(label) || typeof available!=='boolean' || adapters.has(id))continue;
    adapters.set(id,{id,label:label.trim(),available});
  }
  return [...adapters.values()];
}

export class RemoteAgentClient {
  constructor({fetchImpl=globalThis.fetch,onEvent=()=>{}}={}) {
    this.fetch=fetchImpl.bind(globalThis);
    this.onEvent=onEvent;
    this.adapters=null;
  }
  availability() {
    if(!isLocal())return Promise.resolve(this.adapters=readAgentAdapters());
    if(this.availabilityRequest)return this.availabilityRequest;
    const controller=new AbortController();
    this.availabilityController=controller;
    const timeout=setTimeout(()=>controller.abort(),5000);
    const pending=(async()=>{
      try {
        const response=await this.fetch(HOST_URL+'/health',{cache:'no-store',signal:controller.signal});
        return this.adapters=readAgentAdapters(response.ok?await response.json():{});
      }catch{return this.adapters=readAgentAdapters();}
      finally{clearTimeout(timeout);}
    })();
    this.availabilityRequest=pending;
    void pending.then(()=>{if(this.availabilityRequest===pending){this.availabilityRequest=null;this.availabilityController=null;}});
    return pending;
  }
  dispose(){this.availabilityController?.abort();}
  planNpc(prompt,catalog,options={}) {return this.requestNpcDraft('/plan-npc',{prompt,catalog},options);}
  repairNpc(context,options={}) {return this.requestNpcDraft('/repair-npc',{context},options);}
  async requestNpcDraft(endpoint,input,{signal}={}) {
    if(!isLocal())throw fail('AGENT_HOST_LOCAL_ONLY');
    const runId=globalThis.crypto.randomUUID().replaceAll('-','');
    const cancel=()=>{void this.fetch(HOST_URL+'/cancel',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({runId})}).catch(()=>{});};
    signal?.addEventListener('abort',cancel,{once:true});
    try{
      const response=await this.fetch(HOST_URL+endpoint,{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({runId,...input}),signal
      });
      const data=await response.json();
      if(!response.ok)throw fail(data.code||'NPC_PLAN_INVALID_OR_UNAVAILABLE');
      return data;
    }finally{signal?.removeEventListener('abort',cancel);}
  }
  async run(prompt,{backend='pi',signal}={}) {
    if(!isLocal())throw fail('AGENT_HOST_LOCAL_ONLY');
    const adapters=this.adapters ?? await this.availability();
    if(!adapters.some(a=>a.id===backend && a.available))throw fail('AGENT_BACKEND_UNAVAILABLE');
    const runId=globalThis.crypto.randomUUID().replaceAll('-','');
    const cancel=()=>{void this.fetch(HOST_URL+'/cancel',{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({runId})
    }).catch(()=>{});};
    signal?.addEventListener('abort',cancel,{once:true});
    try{
      const response=await this.fetch(HOST_URL+'/run',{
        method:'POST',headers:{'content-type':'application/json','accept':'application/x-ndjson'},
        body:JSON.stringify({runId,prompt,backend}),
        signal
      });
      if(!response.ok){const data=await response.json();throw fail(data.code||'AGENT_HOST_FAILED');}
      if(!response.body)throw fail('AGENT_HOST_STREAM_MISSING');
      const reader=response.body.getReader(),decoder=new TextDecoder();
      let pending='',result=null;
      try {
        while(true){
          const {done,value}=await reader.read();
          if(done)break;
          pending+=decoder.decode(value,{stream:true});
          const lines=pending.split('\n');pending=lines.pop();
          for(const line of lines){
            if(!line.trim())continue;
            const item=JSON.parse(line);
            if(item.type==='run.result')result=item.result;
            else if(item.type==='run.error')throw fail(item.code||'AGENT_HOST_FAILED');
            else this.onEvent(item);
          }
        }
      }finally{reader.releaseLock();}
      if(!result)throw fail('AGENT_HOST_RESULT_MISSING');
      return result;
    }catch(error){
      if(signal?.aborted)return {message:'任务已停止；请重新观察当前世界。',taskStatus:'cancelled',execution:[]};
      throw error;
    }finally{signal?.removeEventListener('abort',cancel);}
  }
}
