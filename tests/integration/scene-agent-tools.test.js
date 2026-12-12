import { describe, expect, it, vi } from 'vitest';
import { AgentTools } from '../../application/AgentTools.js';

describe('AgentTools shared Scene routing', () => {
  const fixture = () => {
    const runtime = {events:{emit:vi.fn()}, trace:{emit:vi.fn()}, skills:{
      invoke:vi.fn(async (name,args,context)=>({success:true,result:{name,args,context}})),
      definitions:vi.fn(()=>[{name:'inspectObject'}]),
      executionPolicy:vi.fn(()=>({mutates:false}))
    }};
    const scene = {executeSkill:vi.fn(async()=>({status:'scene-success'}))};
    return {runtime,scene,tools:new AgentTools(runtime,{scene,profile:'viewer',actor:'agent_a',source:'studio-ui'})};
  };
  it('preserves the bound identity, lineage and Scene routing when selecting another actor', async () => {
    const {runtime,scene,tools}=fixture();
    const args={id:'box',position:[1,0,0]}, context={actor:'forged',profile:'admin',worldProposalLineage:{parentRevisionId:'r1'}};
    await expect(tools.forActor('agent_b').call('moveObject',args,context)).resolves.toEqual({status:'scene-success'});
    expect(scene.executeSkill).toHaveBeenCalledWith('moveObject',args,{
      actor:'agent_b',profile:'viewer',source:'studio-ui',context
    });
    expect(runtime.skills.invoke).not.toHaveBeenCalled();
    expect(runtime.events.emit).not.toHaveBeenCalled();
    await tools.call('inspectObject',{id:'box'},context);
    expect(runtime.skills.invoke).toHaveBeenCalledWith('inspectObject',{id:'box'},{
      actor:'agent_a',profile:'viewer',worldProposalLineage:{parentRevisionId:'r1'}
    });
    expect(runtime.events.emit).toHaveBeenCalledWith('tool.called',{name:'inspectObject',args:{id:'box'},source:'studio-ui'});
    expect(tools.definitions()).toEqual([{name:'inspectObject'}]);
    expect(tools.executionPolicy('inspectObject',{})).toEqual({mutates:false});
  });

  it('propagates registry and Scene failures', async () => {
    const {runtime,scene,tools}=fixture();
    runtime.skills.invoke.mockResolvedValue({success:false,error:{code:'forbidden',message:'Denied'}});
    scene.executeSkill.mockRejectedValue(Object.assign(new Error('Busy'),{code:'SCENE_BUSY'}));
    await expect(tools.call('inspectObject')).rejects.toMatchObject({code:'forbidden'});
    await expect(tools.call('open')).rejects.toMatchObject({code:'SCENE_BUSY'});
    expect(()=>new AgentTools(runtime,{scene:{}})).toThrow(TypeError);
  });
});
