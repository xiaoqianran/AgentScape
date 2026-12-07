import { describe, expect, it, vi } from 'vitest';
import { replaceStudioEnvironment } from '../../apps/studio/runtime/replaceStudioEnvironment.js';

function fixture({replaceFails=false,restoreFails=false,disposeFails=false}={}) {
  const previous={id:'previous-world',dispose:disposeFails?vi.fn(()=>{throw new Error('dispose failed');}):vi.fn()};
  const next={id:'generated-world',dispose:vi.fn()};
  const snapshot={metadata:{name:'Before'},objects:[{id:'chair_1'}]};
  const world={
    environment:previous,
    snapshot:vi.fn(()=>snapshot),
    queries:{listObjects:()=>[{id:'chair_1'},{id:'cup_1'}]},
    clearObjects:vi.fn(async()=>{}),
    replaceEnvironment:vi.fn(async(environment)=>{
      if(replaceFails) throw Object.assign(new Error('replace failed'),{code:'ENVIRONMENT_REPLACE_FAILED'});
      world.environment=environment;
      return {status:'environment-ready'};
    }),
    restore:restoreFails?vi.fn(async()=>{throw new Error('restore failed');}):vi.fn(async()=>{}),
    history:{clear:vi.fn()},
    events:{emit:vi.fn()}
  };
  return {world,previous,next,snapshot};
}

describe('replaceStudioEnvironment',()=>{
  it('clears objects, replaces the environment, disposes the previous environment, and resets history',async()=>{
    const {world,previous,next}=fixture();
    const result=await replaceStudioEnvironment(world,next,{reason:'test-open-world'});
    expect(result).toEqual({status:'world-opened',environmentId:'generated-world',previousEnvironmentId:'previous-world',clearedObjects:2});
    expect(world.clearObjects).toHaveBeenCalledWith({silent:true});
    expect(world.replaceEnvironment).toHaveBeenCalledWith(next,{disposePrevious:false,reason:'test-open-world'});
    expect(previous.dispose).toHaveBeenCalledOnce();
    expect(next.dispose).not.toHaveBeenCalled();
    expect(world.history.clear).toHaveBeenCalledOnce();
    expect(world.events.emit).toHaveBeenCalledWith('scene.cleared',{count:2,reason:'test-open-world'},{isolateListeners:true});
  });

  it('restores the previous scene and disposes the candidate environment when replacement fails',async()=>{
    const {world,next,snapshot}=fixture({replaceFails:true});
    await expect(replaceStudioEnvironment(world,next)).rejects.toMatchObject({code:'ENVIRONMENT_REPLACE_FAILED'});
    expect(world.restore).toHaveBeenCalledWith(snapshot);
    expect(next.dispose).toHaveBeenCalledOnce();
    expect(world.history.clear).not.toHaveBeenCalled();
  });

  it('does not invalidate a successful replacement when previous environment disposal fails',async()=>{
    const {world,next}=fixture({disposeFails:true});
    const result=await replaceStudioEnvironment(world,next);
    expect(result).toMatchObject({status:'world-opened',environmentId:'generated-world',warning:{code:'PREVIOUS_ENVIRONMENT_DISPOSE_FAILED',message:'dispose failed'}});
    expect(world.environment).toBe(next);
    expect(next.dispose).not.toHaveBeenCalled();
  });

  it('can defer previous environment disposal to a higher-level session transaction',async()=>{
    const {world,previous,next}=fixture();
    const result=await replaceStudioEnvironment(world,next,{disposePrevious:false});
    expect(result).toMatchObject({status:'world-opened',environmentId:'generated-world'});
    expect(previous.dispose).not.toHaveBeenCalled();
    expect(world.environment).toBe(next);
  });

  it('reports rollback failure as an aggregate error',async()=>{
    const {world,next}=fixture({replaceFails:true,restoreFails:true});
    await expect(replaceStudioEnvironment(world,next)).rejects.toMatchObject({code:'STUDIO_ENVIRONMENT_REPLACE_ROLLBACK_FAILED'});
  });
});

it('releases a detached candidate even if restoring the old scene fails',async()=>{
  const {world,previous,next}=fixture({replaceFails:true,restoreFails:true});
  world.quarantine=vi.fn();
  await expect(replaceStudioEnvironment(world,next)).rejects.toMatchObject({code:'STUDIO_ENVIRONMENT_REPLACE_ROLLBACK_FAILED'});
  expect(next.dispose).toHaveBeenCalledOnce();
  expect(previous.dispose).not.toHaveBeenCalled();
  expect(world.quarantine).toHaveBeenCalledWith('STUDIO_ENVIRONMENT_REPLACE_ROLLBACK_FAILED');
});

it('does not clear or dispose a live environment when asked to replace it with itself',async()=>{
  const {world,previous}=fixture();
  await expect(replaceStudioEnvironment(world,previous)).resolves.toMatchObject({status:'world-opened',clearedObjects:0,reused:true});
  expect(world.clearObjects).not.toHaveBeenCalled();
  expect(previous.dispose).not.toHaveBeenCalled();
});
