import {it,expect,vi} from 'vitest';
import {EditorCommandQueue} from '../../apps/studio/editor/EditorCommandQueue.js';

it('catalog and preview do not enter the mutation queue; explicit apply uses the captured revision',async()=>{
  const scene={npc:vi.fn(async()=>({value:{valid:true}})),getRevision:()=>8};
  const onCommitted=vi.fn(),queue=new EditorCommandQueue({tools:{call:vi.fn()},scene,onCommitted});
  const catalog={operation:'catalog',actorId:'leader'};
  const config={goal:{kind:'mission',goals:[{id:'see',kind:'observe',targetId:'signal'}]}};
  const preview={operation:'preview',actorId:'leader',config};
  await queue.npc(catalog);await queue.npc(preview,{expectedRevision:5});
  expect(queue.snapshot().revision).toBe(0);expect(onCommitted).not.toHaveBeenCalled();
  expect(scene.npc).toHaveBeenNthCalledWith(1,catalog,{expectedRevision:undefined});
  expect(scene.npc).toHaveBeenNthCalledWith(2,preview,{expectedRevision:5});
  const apply={operation:'apply-plan',actorId:'leader',config};
  await queue.npc(apply,{expectedRevision:5});
  expect(queue.snapshot().revision).toBe(1);expect(onCommitted).toHaveBeenCalledTimes(1);
  expect(scene.npc).toHaveBeenNthCalledWith(3,apply,{requestId:expect.any(String),expectedRevision:5});
});

it('keeps recovery inspection and preview outside the mutation queue and applies with the captured revision',async()=>{
  const scene={npc:vi.fn(async()=>({value:{valid:true}})),getRevision:()=>8};
  const onCommitted=vi.fn(),queue=new EditorCommandQueue({tools:{call:vi.fn()},scene,onCommitted});
  const context={operation:'repair-context',actorId:'leader'};
  const proposal={workerId:'leader',goalId:'inspect',repairCount:0,candidateId:'approach-0',position:[1,0,0],reason:'Approach'};
  const preview={operation:'preview-repair',actorId:'leader',proposal};
  await queue.npc(context);await queue.npc(preview,{expectedRevision:5});
  expect(queue.snapshot().revision).toBe(0);expect(onCommitted).not.toHaveBeenCalled();
  expect(scene.npc).toHaveBeenNthCalledWith(2,preview,{expectedRevision:5});
  const apply={operation:'apply-repair',actorId:'leader',proposal};
  await queue.npc(apply,{expectedRevision:5});
  expect(queue.snapshot().revision).toBe(1);expect(onCommitted).toHaveBeenCalledTimes(1);
  expect(scene.npc).toHaveBeenNthCalledWith(3,apply,{requestId:expect.any(String),expectedRevision:5});
});