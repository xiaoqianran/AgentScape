import {it,expect,vi} from 'vitest';
import {runHomeDraft} from '../../apps/agent-host/HomeDraftRun.mjs';
import {bindAgentCreativeTool} from '../../apps/agent-host/AgentCreativeTool.mjs';

it('reuses the private tool schema over real local MCP; no grant/identity fields or post-run calls',async()=>{
  const dispatch=vi.fn(async()=>({status:'saved'})),principal={};
  const creative=bindAgentCreativeTool({dispatch},{actorId:'writer',principal});
  let retained;
  await runHomeDraft({async run({tools}){
    expect(tools.map(t=>t.name)).toEqual(['private_workspace']);
    retained=tools[0];
    await expect(retained.execute('x',{action:'write',actorId:'visitor',content:'x',path:'index.html'})).rejects.toThrow();
    const result=await retained.execute('y',{action:'write',content:'x',path:'index.html'});
    expect(result.content[0].text).toContain('saved');
  }},creative,'draft',AbortSignal.timeout(5000));
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.calls[0][0]).toBe(principal);
  await expect(retained.execute('z',{action:'list'})).rejects.toThrow();
});

it('cancels an uncooperative author and closes its tools',async()=>{
  const ready=Promise.withResolvers(),stop=new AbortController();
  const creative=bindAgentCreativeTool({dispatch:vi.fn()},{actorId:'writer',principal:{}});
  const running=runHomeDraft({run({tools}){ready.resolve(tools[0]);return new Promise(()=>{});}},creative,'draft',stop.signal);
  const tool=await ready.promise;stop.abort();
  await expect(running).rejects.toThrow('DRAFT_CANCELLED');
  await expect(tool.execute('late',{action:'list'})).rejects.toThrow();
});
