import {describe,it,expect,vi} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createAgentAdapters,runRegisteredAdapter} from '../../apps/agent-host/AgentAdapters.js';

const token='t'.repeat(32), config={mcpToken:token};
const descriptor={id:'local-demo',label:'Local demo',run:async()=>({})};
const reply={content:[{type:'text',text:'{"status":"succeeded"}'}]};
function fixture(run,execute=async()=>reply,expectedWorldSessionId='test-world'){
  const abort=new AbortController(), close=vi.fn(), emit=vi.fn();
  const connect=vi.fn(async()=>({worldSessionId:'test-world',close,
    tools:[{name:'scene_add_model',parameters:{},execute}]}));
  return {close,emit,abort,start:()=>runRegisteredAdapter({...descriptor,run},{
    prompt:'task',configuration:config,expectedWorldSessionId,emit,signal:abort.signal
  },connect)};
}

describe('trusted host adapter contract',()=>{
  it('requires a unique, nonreserved id, callable run, public label and configured transport',()=>{
    const registry=(adapters,configuration=config)=>createAgentAdapters({config:configuration,adapters});
    for(const bad of ['pi','dsh','legacy','constructor','bad--id','file:///adapter','x'.repeat(65)])
      expect(()=>registry([{...descriptor,id:bad}])).toThrow('AGENT_ADAPTER_INVALID');
    for(const bad of [{label:'\nX'},{label:' '},{run:null},{isAvailable:true}])
      expect(()=>registry([{...descriptor,...bad}])).toThrow('AGENT_ADAPTER_INVALID');
    expect(()=>registry([descriptor,descriptor])).toThrow('AGENT_ADAPTER_INVALID');
    expect(registry([descriptor]).get(descriptor.id).available).toBe(true);
    expect(registry([descriptor],{}).get(descriptor.id).available).toBe(false);
    expect(registry([{...descriptor,isAvailable:()=>false}]).get(descriptor.id).available).toBe(false);
    const injected=createAgentAdapters({config:{...config,dshPatch:'p',dshProvider:'p',dshModel:'m'},backends:{pi:vi.fn()}});
    expect(injected.get('dsh').available).toBe(false);
  });
  it('rejects session drift before a framework sees tools',async()=>{
    const run=vi.fn(),f=fixture(run,undefined,'other-world');
    await expect(f.start()).rejects.toThrow('WORLD_SESSION_CHANGED');
    expect(run).not.toHaveBeenCalled();expect(f.close).toHaveBeenCalledOnce();
  });
  it('retains real write receipts after failure without returning private framework errors',async()=>{
    const f=fixture(async({tools})=>{
      await tools[0].execute('create-one',{model:{id:'desk'}});
      throw new Error('private provider details');
    });
    const result=await f.start();
    expect(result.error).toBe('AGENT_ADAPTER_FAILED');
    expect(result.execution).toMatchObject([{tool:'scene_add_model',mutates:true,targetId:'desk'}]);
    expect(JSON.stringify(result)).not.toContain('private provider details');
  });
  it('drains outstanding calls, rejects concurrent and post-return calls, ignores fake receipts',async()=>{
    const entered=Promise.withResolvers(), release=Promise.withResolvers(); let retained,first;
    const invoke=vi.fn(async()=>release.promise);
    const f=fixture(async input=>{
      expect(Object.keys(input).sort()).toEqual(['prompt','signal','tools']);
      retained=input.tools[0];
      first=retained.execute('one',{model:{id:'real'}});
      await expect(retained.execute('two',{})).rejects.toThrow('AGENT_TOOL_NOT_AVAILABLE');
      entered.resolve();
      return {verified:true,worldSessionId:'wrong',execution:['fake'],message:'ack'};
    },invoke);
    const done=f.start();await entered.promise;await new Promise(r=>setImmediate(r));
    expect(f.close).not.toHaveBeenCalled();
    release.resolve(reply);await first;
    const result=await done;
    expect(result.worldSessionId).toBe('test-world');expect(result).not.toHaveProperty('verified');
    expect(result.execution).toMatchObject([{targetId:'real'}]);
    await expect(retained.execute('late',{})).rejects.toThrow('AGENT_TOOL_NOT_AVAILABLE');
    expect(f.close).toHaveBeenCalledOnce();expect(invoke).toHaveBeenCalledOnce();
  });
  it('records a pending failure even if the framework already returned',async()=>{
    const entered=Promise.withResolvers(),release=Promise.withResolvers();
    const f=fixture(({tools})=>{
      void tools[0].execute('late-failure',{}).catch(()=>{});
      entered.resolve();
    },()=>release.promise);
    const done=f.start();await entered.promise;await new Promise(r=>setImmediate(r));
    release.reject(new Error('write receipt uncertain'));
    expect((await done).execution[0].outcome.state).toBe('failed');
    expect(f.close).toHaveBeenCalledOnce();
  });
  it('does not dispatch after cancellation',async()=>{
    const invoke=vi.fn(),f=fixture(async({tools})=>{f.abort.abort();await tools[0].execute('late',{});},invoke);
    await f.start();expect(invoke).not.toHaveBeenCalled();expect(f.close).toHaveBeenCalledOnce();
  });
  it('runs a real restricted MCP observation without loading Pi or DSH packages',async()=>{
    const script=new URL('./fixtures/standalone-adapter.mjs',import.meta.url);
    const {stdout}=await promisify(execFile)(process.execPath,[fileURLToPath(script)]);
    expect(stdout).toContain('third-party adapter observed via restricted MCP');
  },30000);
});
