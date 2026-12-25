import {it,expect,vi} from 'vitest';
import {TaskPanel} from '../../apps/studio/ui/task/TaskPanel.js';
import {readAgentAdapters,RemoteAgentClient} from '../../apps/studio/agent/RemoteAgentClient.js';

const builtins=readAgentAdapters({backends:{pi:true,dsh:false}});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

it('respects a user-selected Legacy backend when Pi availability arrives late',async()=>{
  let release;
  const available=new Promise(resolve=>release=resolve);
  const panel=new TaskPanel();
  panel.attachAgent({agent:null,gateway:{isConfigured:()=>false}});
  panel.attachExternalBackends({availability:()=>available});
  await panel.selectBackend('legacy');
  release(builtins);
  await tick();
  expect(panel.snapshot().backend).toBe('legacy');
  expect(panel.snapshot().available).toBe(false);
  panel.dispose();
});

it('ignores an obsolete automatic Pi selection that resolves after manual Legacy choice',async()=>{
  let finishPi,requests=0;
  const panel=new TaskPanel();
  panel.attachAgent({agent:null,gateway:{isConfigured:()=>false}});
  panel.attachExternalBackends({availability:()=>{
    requests++;
    return requests===1 ? Promise.resolve(builtins)
      : new Promise(resolve=>finishPi=resolve);
  }});
  await tick();
  expect(typeof finishPi).toBe('function');
  await panel.selectBackend('legacy');
  finishPi(builtins);
  await tick();
  expect(panel.snapshot().backend).toBe('legacy');
  expect(panel.snapshot().available).toBe(false);
  panel.dispose();
});

it('prefers Pi automatically before any explicit user choice',async()=>{
  const panel=new TaskPanel();
  panel.attachAgent({agent:null,gateway:{isConfigured:()=>false}});
  panel.attachExternalBackends({availability:async()=>builtins});
  await tick();
  expect(panel.snapshot().backend).toBe('pi');
  expect(panel.snapshot().available).toBe(true);
  panel.dispose();
});

it('lists only public adapter metadata and accepts old two-boolean hosts',()=>{
  expect(readAgentAdapters({backends:{pi:true,dsh:'true',other:true}})).toEqual([
    {id:'pi',label:'Pi',available:true},{id:'dsh',label:'DSH',available:false}]);
  const adapter={id:'other-agent',label:'Other Agent',available:true};
  expect(readAgentAdapters({adapters:[{...adapter,secret:'not public'}, {...adapter,id:'legacy'},
    {...adapter,id:'file:///not-an-id'}, {...adapter,available:'yes'}, {...adapter,id:'constructor'}]})).toEqual([adapter]);
  expect(readAgentAdapters({adapters:null,backends:{pi:true}})).toEqual([]);
});

it('requires a fresh advertised selection; losing it cannot dispatch to another backend',async()=>{
  const adapter={id:'other-agent',label:'Other Agent',available:true};
  const remote={availability:vi.fn().mockResolvedValueOnce([adapter]).mockResolvedValueOnce([]),run:vi.fn()};
  const legacy={run:vi.fn()}, panel=new TaskPanel();
  panel.attachAgent({agent:legacy,gateway:{isConfigured:()=>true}});
  panel.attachExternalBackends(remote,{probe:false});
  expect(remote.availability).not.toHaveBeenCalled();
  await panel.refreshBackends();
  expect(await panel.selectBackend('unknown')).toBe(false);
  expect(await panel.selectBackend(adapter.id)).toBe(false);
  expect(panel.snapshot()).toMatchObject({backend:adapter.id,available:false});
  expect(await panel.submit('look')).toBeNull();
  expect(remote.run).not.toHaveBeenCalled();expect(legacy.run).not.toHaveBeenCalled();
  panel.dispose();
});

it('clears cached plugin availability when a later discovery fails',async()=>{
  vi.stubGlobal('location',{hostname:'127.0.0.1'});
  try {
    const fetchImpl=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({adapters:[
      {id:'custom',label:'Custom',available:true}]}))).mockRejectedValueOnce(new Error('offline'));
    const client=new RemoteAgentClient({fetchImpl});
    await client.availability();await client.availability();
    await expect(client.run('look',{backend:'custom'})).rejects.toMatchObject({code:'AGENT_BACKEND_UNAVAILABLE'});
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  } finally {vi.unstubAllGlobals();}
});

it('keeps direct RemoteAgentClient.run usable without manually probing first',async()=>{
  vi.stubGlobal('location',{hostname:'127.0.0.1'});
  try {
    const result={taskStatus:'no-mutation',execution:[]};
    const fetchImpl=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({backends:{pi:true}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({type:'run.result',result})+'\n'));
    const client=new RemoteAgentClient({fetchImpl});
    await expect(client.run('look')).resolves.toEqual(result);
    expect(fetchImpl.mock.calls.map(([url])=>new URL(url).pathname)).toEqual(['/health','/run']);
  } finally {vi.unstubAllGlobals();}
});
