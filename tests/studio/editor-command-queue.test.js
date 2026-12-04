import { describe, expect, it, vi } from 'vitest';
import { EditorCommandQueue } from '../../apps/studio/editor/EditorCommandQueue.js';

describe('EditorCommandQueue',()=>{
  it('serializes editor mutations instead of overlapping writes',async()=>{
    const order=[];
    let releaseFirst;
    const firstGate=new Promise(resolve=>{releaseFirst=resolve;});
    const tools={
      call:vi.fn(async(name,args)=>{
        order.push('start:' + args.id);
        if(args.id === 'first') await firstGate;
        order.push('end:' + args.id);
        return {name,args};
      })
    };
    const queue=new EditorCommandQueue({tools});

    const first=queue.runtimeAction('open','first');
    const second=queue.runtimeAction('open','second');
    await Promise.resolve();
    expect(order).toEqual(['start:first']);

    releaseFirst();
    await Promise.all([first,second]);
    expect(order).toEqual(['start:first','end:first','start:second','end:second']);
    expect(queue.snapshot()).toMatchObject({pending:0,revision:2,lastError:null});
  });

  it('routes Authoring edits through AuthoringDocument.patch with revision labels',async()=>{
    const patch=vi.fn(()=>({version:1}));
    const onCommitted=vi.fn();
    const queue=new EditorCommandQueue({
      tools:{call:vi.fn()},
      authoring:{patch},
      onCommitted
    });

    await queue.renameAuthoringNode('wall_01','North Wall');
    await queue.transformAuthoringNode('wall_01',{position:[1,2,3],scale:[2,2,2]});

    expect(patch).toHaveBeenNthCalledWith(1,{
      update:[{id:'wall_01',name:'North Wall'}]
    },{label:'Rename wall_01'});
    expect(patch).toHaveBeenNthCalledWith(2,{
      update:[{
        id:'wall_01',
        components:{
          transform:{
            type:'Transform',
            properties:{position:[1,2,3],scale:[2,2,2]}
          }
        }
      }]
    },{label:'Transform wall_01'});
    expect(onCommitted).toHaveBeenCalledTimes(2);
  });

  it('preserves queue health after a failed mutation',async()=>{
    const tools={
      call:vi.fn()
        .mockRejectedValueOnce(new Error('blocked'))
        .mockResolvedValueOnce({ok:true})
    };
    const queue=new EditorCommandQueue({tools});

    await expect(queue.runtimeAction('open','door_01')).rejects.toThrow('blocked');
    await expect(queue.runtimeAction('open','door_02')).resolves.toEqual({ok:true});
    expect(queue.snapshot()).toMatchObject({pending:0,revision:1,lastError:null});
  });
});

it('routes prefab capture and instantiate through the shared Scene transaction and revision',async()=>{
  const prefab={schema:'agentscape.prefab',schemaVersion:1,name:'Station',members:[]};
  const scene={getRevision:()=>7,prefab:vi.fn(async request=>({status:'succeeded',value:request.operation==='capture'?prefab:{committed:true}}))};
  const queue=new EditorCommandQueue({tools:{call:vi.fn()},scene});
  expect((await queue.capturePrefab({name:'Station',ids:['sensor']})).value).toBe(prefab);
  await queue.instantiatePrefab({prefab,instanceId:'station'});
  expect(scene.prefab).toHaveBeenLastCalledWith(expect.objectContaining({operation:'instantiate',instanceId:'station',expectedRevision:7,requestId:expect.any(String)}));
  expect(queue.snapshot().revision).toBe(1);
});

it('routes NPC edits through the same revision-aware scene queue',async()=>{
  const scene={getRevision:()=>7,npc:vi.fn(async()=>({revision:8,value:{actors:[]}}))};
  const queue=new EditorCommandQueue({tools:{call:vi.fn()},scene});
  await queue.npc({operation:'status'});
  expect(scene.npc).toHaveBeenLastCalledWith({operation:'status'});
  expect(queue.snapshot().revision).toBe(0);
  const request={operation:'set',actorId:'agent_01',config:{goal:{kind:'watch',targetId:'target'},horizontalFov:120}};
  await queue.npc(request,{expectedRevision:6});
  expect(scene.npc).toHaveBeenLastCalledWith(request,{requestId:expect.any(String),expectedRevision:6});
  expect(queue.snapshot().revision).toBe(1);
});
