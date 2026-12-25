import {describe,it,expect,vi,afterEach} from 'vitest';
import {readCapabilityStatus,readCapabilityHealth,isStandaloneHost} from '../../apps/studio/config/capabilityEntry.js';
import {defaultAutoMcpEnabled} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';
import {SharedWorldRepository} from '../../apps/studio/code-project/SharedWorldRepository.js';
import {RemoteAgentClient} from '../../apps/studio/agent/RemoteAgentClient.js';

afterEach(async()=>{
  // Reset the page-local host declaration before restoring the original fetch.
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({capabilities:{}})})));
  await readCapabilityStatus();
  vi.unstubAllGlobals();
});
describe('standalone host defaults',()=>{
  it('distinguishes missing repository routes from a malformed API response',async()=>{
    const fetchImpl=vi.fn()
      .mockResolvedValueOnce(new Response('<!doctype html>',{headers:{'content-type':'text/html; charset=utf-8'}}))
      .mockResolvedValueOnce(new Response('{',{headers:{'content-type':'application/json'}}));
    const repo=new SharedWorldRepository({fetchImpl});
    await expect(repo.list()).rejects.toMatchObject({code:'WORLD_REPOSITORY_UNCONFIGURED'});
    await expect(repo.list()).rejects.toMatchObject({code:'WORLD_REPOSITORY_INVALID_RESPONSE'});
  });
  it('recognizes the declared mode and stops shared network calls',async()=>{
    const fetch=vi.fn(async()=>({ok:true,json:async()=>({hostMode:'standalone',capabilities:{agent:{available:false},'asset.compile':{available:false}}})}));
    vi.stubGlobal('fetch',fetch);
    const status=await readCapabilityStatus();
    expect(status.hostMode).toBe('standalone');
    expect(isStandaloneHost()).toBe(true);
    await expect(new SharedWorldRepository().list()).rejects.toThrow('WORLD_REPOSITORY_UNCONFIGURED');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('isolates standalone opt-in from legacy auto-connect preferences',()=>{
    vi.stubGlobal('location',{hostname:'127.0.0.1'});
    const settings=new Map([['agentscape.mcp.autoEnabled.v1','true']]);
    vi.stubGlobal('localStorage',{getItem:key=>settings.get(key)??null});
    expect(defaultAutoMcpEnabled()).toBe(true);
    expect(defaultAutoMcpEnabled({standalone:true})).toBe(false);
    expect(defaultAutoMcpEnabled({standalone:true,explicit:true})).toBe(true);
    settings.set('agentscape.mcp.standalone.autoEnabled.v1','false');
    expect(defaultAutoMcpEnabled({standalone:true,explicit:true})).toBe(false);
  });
  it('shares an in-flight explicit agent health probe and releases it on dispose',async()=>{
    vi.stubGlobal('location',{hostname:'127.0.0.1'});
    const fetch=vi.fn((url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true})));
    const client=new RemoteAgentClient({fetchImpl:fetch});
    const a=client.availability(),b=client.availability();
    expect(a).toBe(b);expect(fetch).toHaveBeenCalledTimes(1);
    client.dispose();expect(await a).toEqual([{id:'pi',label:'Pi',available:false},{id:'dsh',label:'DSH',available:false}]);
  });
});
