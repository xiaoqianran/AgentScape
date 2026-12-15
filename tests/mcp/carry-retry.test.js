import {expect,it,vi} from 'vitest';
import {HeadlessWorldHost} from '../../apps/mcp-server/HeadlessWorldHost.js';

it('warns before exhaustion and preserves the action counter on rejection',async()=>{
  const host=await HeadlessWorldHost.create({codeExecution:{mode:'disabled'}});
  try{
    for(let i=0;i<255;i++)await host.budget.acquire();
    expect(host.actionBudget.advice).toContain('scene_save');
    const args={actorId:'agent_01',targetId:'cabinet_01',action:'open'};
    await host.execute('approachAndInteract',args);
    await expect(host.execute('approachAndInteract',args)).rejects.toThrow('ACTION_BUDGET_EXHAUSTED');
    expect(host.actionBudget).toMatchObject({used:256,remaining:0});
  }finally{host.close()}
}, 30_000);

it.each([true,false])('replans a blocked turn once and preserves custody on failure (second turn clear=%s)',async clear=>{
  const host=await HeadlessWorldHost.create({codeExecution:{mode:'disabled'}});
  try{
    const actorId='agent_01',targetId='table_01';
    await host.execute('approachAndInteract',{actorId,targetId:'cabinet_01',action:'open'});
    expect((await host.execute('approachAndPickup',{actorId,targetId:'cup_01'})).state).toBe('verified');
    const system=host.world.interactions;
    const turn=vi.spyOn(system,'reorientHeldToward');
    const blocked={clear:false,reason:'CARRY_REORIENT_BLOCKED'};
    if(clear)turn.mockReturnValueOnce(blocked);
    else turn.mockReturnValue(blocked);
    const {result}=await host.execute('approachAndPlace',{actorId,supportId:targetId,surfaceId:'top'});
    expect(result.previousAttempt?.reason,JSON.stringify(result)).toBe(blocked.reason);
    expect(turn).toHaveBeenCalledTimes(2);
    if(clear){
      expect(result.supportVerified).toBe(true);
      expect(result.pose.position).not.toEqual(result.previousAttempt.pose.position);
    }else{
      expect(result.stillHeld).toBe(true);
      expect(system.heldByAgent(actorId)).toBe('cup_01');
    }
  }finally{host.close()}
},20000);
