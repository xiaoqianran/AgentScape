import {it,expect,vi} from 'vitest';
import {EditorCommandQueue} from '../../apps/studio/editor/EditorCommandQueue.js';
function harness(){let release;const gate=new Promise(resolve=>{release=resolve;});const scene={inspect:()=>({source:'asset'}),interact:vi.fn(()=>({id:'job'})),waitJob:vi.fn(()=>gate)};return {scene,release,queue:new EditorCommandQueue({tools:{call:vi.fn()},scene})};}
it('deduplicates before either surface receives its first render and shares the operation',async()=>{
 const {scene,release,queue}=harness();const input={actor:'agent',target:'cup',action:'pickup'};
 const first=queue.executeAffordance(input),second=queue.executeAffordance({...input});
 expect(first).toBe(second);expect(queue.isActionPending('cup')).toBe(true);
 await Promise.resolve();await Promise.resolve();expect(scene.interact).toHaveBeenCalledTimes(1);
 release({status:'succeeded',result:{verification:{status:'verified'}}});await first;
 expect(queue.actionSnapshot('agent','cup')).toMatchObject({operationId:1,targetId:'cup',status:'succeeded'});
 expect(queue.actionSnapshot('agent','table')).toBeNull();expect(queue.actionSnapshot('another-agent','cup')).toBeNull();
 expect(queue.isActionPending('cup')).toBe(false);
});
it('does not queue a conflicting second action and retains verification failures only on the target',async()=>{
 const {queue,release}=harness();const input={actor:'agent',target:'cup',action:'pickup'};
 const first=queue.executeAffordance(input);const failure=expect(first).rejects.toThrow('交互未验证');
 await expect(queue.executeAffordance({...input,action:'push'})).rejects.toThrow('已有动作');
 release({status:'failed',result:{verification:{status:'failed'},value:{reason:'blocked'}}});await failure;
 expect(queue.actionSnapshot('agent','cup')).toMatchObject({status:'failed'});
 expect(queue.actionSnapshot('agent','table')).toBeNull();expect(queue.isActionPending('cup')).toBe(false);
});

it('isolates completion from a previous world even when the new world reuses target ids',async()=>{
 const {queue,release}=harness();const old=queue.executeAffordance({actor:'agent',target:'cup',action:'pickup'});const rejected=expect(old).rejects.toThrow('世界已切换');
 await Promise.resolve();await Promise.resolve();queue.actions.reset();
 release({status:'succeeded',result:{verification:{status:'verified'}}});await rejected;
 expect(queue.actionSnapshot('agent','cup')).toBeNull();expect(queue.isActionPending('cup')).toBe(false);
});


it('cancels the exact navigation job, preserves the original request and does not report verification',async()=>{
  const {scene,release,queue}=harness();scene.cancelJob=vi.fn(()=>({id:'job',status:'running',cancellationRequested:true}));
  const pending=queue.executeNavigation({actor:'agent',position:[1,2,3]});
  const rejected=expect(pending).rejects.toMatchObject({code:'SCENE_ACTION_CANCELLED'});
  await Promise.resolve();await Promise.resolve();
  expect(scene.interact).toHaveBeenCalledWith({action:'navigate',actor:'agent',position:[1,2,3]});
  expect(queue.cancelAffordance('agent')).toMatchObject({cancellationRequested:true});
  expect(scene.cancelJob).toHaveBeenCalledWith('job');
  release({status:'cancelled',result:{verification:{status:'unverified'}}});await rejected;
  expect(queue.actionSnapshot('agent','agent')).toMatchObject({status:'cancelled',error:''});
  expect(queue.isActionPending('agent')).toBe(false);
});

it('clears completed evidence on a restore without abandoning an active job',async()=>{
  const {scene,release,queue}=harness();
  const pending=queue.executeAffordance({actor:'agent',target:'cup',action:'invoke',source:'native-physics',name:'pickup',args:{}});
  queue.actions.clearCompleted();expect(queue.isActionPending('cup')).toBe(true);
  await Promise.resolve();await Promise.resolve();
  expect(scene.interact).toHaveBeenCalledWith({actor:'agent',target:'cup',action:'invoke',source:'native-physics',name:'pickup',args:{}});
  release({status:'succeeded',result:{verification:{status:'verified'}}});await pending;
  expect(queue.actionSnapshot('agent','cup').status).toBe('succeeded');
  queue.actions.clearCompleted();expect(queue.actionSnapshot('agent','cup')).toBeNull();
});

it('routes portal clicks through the verified Scene Job without inspecting a portal as an object',async()=>{
 const {scene,release,queue}=harness();
 scene.inspect=vi.fn(()=>{throw new Error('Not an entity');});
 scene.listPortals=()=>[{id:'east'}];
 scene.cancelJob=vi.fn();
 expect(queue.listPortals()).toEqual([{id:'east'}]);
 const first=queue.executePortal({actor:'agent',portalId:'east'});
 expect(queue.executePortal({actor:'agent',portalId:'east'})).toBe(first);
 await Promise.resolve();await Promise.resolve();
 expect(scene.inspect).not.toHaveBeenCalled();
 expect(scene.interact).toHaveBeenCalledWith({action:'portal',actor:'agent',portalId:'east'});
 release({status:'succeeded',result:{verification:{status:'verified'},value:{physicsVerified:true,movement:'portal'}}});
 await first;
 expect(queue.actionSnapshot('agent','$portal:east')).toMatchObject({status:'succeeded',feedback:'物理状态已验证'});
});

it('keeps a verified action successful when presentation or logging observers fail', async()=>{
  const report=vi.spyOn(console,'error').mockImplementation(()=>{});
  try {
    const {queue,scene,release}=harness();
    queue.actions.log=()=>{throw new Error('broken logger');};
    queue.subscribeActions(()=>{throw new Error('broken action observer');});
    const observed=vi.fn();
    queue.subscribeActions(observed);
    const input={actor:'agent',target:'cup',action:'pickup'};
    const pending=queue.executeAffordance(input);
    expect(queue.executeAffordance(input)).toBe(pending);
    await Promise.resolve();await Promise.resolve();
    release({status:'succeeded',result:{verification:{status:'verified'}}});
    await expect(pending).resolves.toEqual({verification:{status:'verified'}});
    expect(scene.interact).toHaveBeenCalledOnce();
    expect(queue.actionSnapshot('agent','cup').status).toBe('succeeded');
    expect(queue.isActionPending('cup')).toBe(false);
    expect(observed).toHaveBeenCalled();
    expect(report).toHaveBeenCalled();
  } finally {report.mockRestore();}
});
