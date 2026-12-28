import {describe,it,expect,vi} from 'vitest';
import {InteractionSystem} from '../../modules/world/runtime/systems/InteractionSystem.js';
import {WorldAgentSystem} from '../../modules/world/runtime/WorldAgentSystem.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {EntityCapabilityRegistry} from '../../modules/world/runtime/EntityCapabilityRegistry.js';

const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
describe('multi-agent interaction reservations',()=>{
  it('prevents two agents from concurrently approaching the same interaction target and releases on completion',async()=>{
    const store=new ObjectStore(),entities=new EntityCapabilityRegistry();
    for(const id of ['agent_a','agent_b']){const record={manifest:{type:'agent'},object:{}};store.add(id,record);entities.register({id,object:record.object,manifest:record.manifest});}
    store.add('cabinet_01',{manifest:{type:'cabinet'},object:{}});
    const runtime={store,entities,ready:true,commands:{}},agents=new WorldAgentSystem(runtime);
    const system=Object.create(InteractionSystem.prototype);system.agentCoordinator=agents;
    const pending=deferred();system.performApproachAndInteract=vi.fn(()=>pending.promise);
    const first=system.approachAndInteract('agent_a','cabinet_01','open');
    await Promise.resolve();
    const second=await system.approachAndInteract('agent_b','cabinet_01','open');
    expect(second).toMatchObject({status:'interaction-blocked',reason:'TARGET_RESERVED',reservedBy:'agent_a'});
    expect(system.performApproachAndInteract).toHaveBeenCalledTimes(1);
    pending.resolve({status:'action-completed',targetReached:true});
    await expect(first).resolves.toMatchObject({status:'action-completed'});
    expect(agents.status().reservations).toEqual([]);
  });
  it('releases a target reservation after pickup failure as well as success',async()=>{
    const store=new ObjectStore(),entities=new EntityCapabilityRegistry();
    for(const id of ['agent_a']){const record={manifest:{type:'agent'},object:{}};store.add(id,record);entities.register({id,object:record.object,manifest:record.manifest});}
    store.add('cup_01',{manifest:{type:'cup'},object:{},state:{}});
    const agents=new WorldAgentSystem({store,entities,ready:true,commands:{}});
    const system=Object.create(InteractionSystem.prototype);system.agentCoordinator=agents;
    system.assertAgentCarryable=vi.fn();
    system.performApproachAndPickup=vi.fn(async()=>({status:'pickup-blocked',reason:'NO_PICKUP_TRANSFER_POSE'}));
    await expect(system.approachAndPickup('agent_a','cup_01')).resolves.toMatchObject({status:'pickup-blocked'});
    expect(agents.status().reservations).toEqual([]);
  });
});

it('cancels a late approach when its target was removed and recreated under the same ID',async()=>{
  const store=new ObjectStore();
  store.add('actor',{manifest:{type:'agent'},active:true});
  store.add('door',{manifest:{type:'door'},active:true});
  const agents=new WorldAgentSystem({store});
  const system=Object.create(InteractionSystem.prototype);system.agentCoordinator=agents;
  system.assertSupports=vi.fn();system.heldByAgent=vi.fn(()=>null);system.locomotion={};system.manipulationEpoch=0;
  const pending=deferred();system.findInteractionPose=vi.fn(()=>pending.promise);system.navigateToPose=vi.fn();
  const run=system.approachAndInteract('actor','door','open');
  agents.releaseTarget('door');store.delete('door');store.add('door',{manifest:{type:'door'},active:true});
  pending.resolve({position:[0,0,0]});
  await expect(run).resolves.toMatchObject({status:'interaction-blocked',reason:'ACTION_CANCELLED_OR_TARGET_REMOVED'});
  expect(system.navigateToPose).not.toHaveBeenCalled();
});
it('blocks low-level pickup and joint commands while an embodied action owns the target',()=>{
  const store=new ObjectStore();store.add('actor',{manifest:{type:'agent'}});store.add('object',{manifest:{type:'prop'}});
  const agents=new WorldAgentSystem({store});
  const system=Object.create(InteractionSystem.prototype);system.agentCoordinator=agents;
  system.articulationRuntime={execute:vi.fn()};
  const lease=agents.reserveTarget('actor','object');
  expect(()=>system.pickup('object')).toThrow();
  expect(()=>system.setArticulationAction('object','open',{})).toThrow();
  expect(system.articulationRuntime.execute).not.toHaveBeenCalled();
  system.setArticulationAction('object','open',{},lease);
  expect(system.articulationRuntime.execute).toHaveBeenCalledOnce();
});

it('does not allow a revoked pickup to resume navigation or release a new reservation',async()=>{
  const store=new ObjectStore();
  store.add('agent_a',{manifest:{type:'agent'},active:true});
  store.add('agent_b',{manifest:{type:'agent'},active:true});
  const target={manifest:{type:'cup'},active:true,state:{}};
  store.add('target',target);
  const agents=new WorldAgentSystem({store,ready:true});
  const system=Object.create(InteractionSystem.prototype);
  system.store=store;
  system.agentCoordinator=agents;
  system.manipulationEpoch=0;
  system.assertAgentCarryable=()=>target;
  const plan=deferred();
  system.findPickupPlan=()=>plan.promise;
  system.navigateToPose=vi.fn();
  const pending=system.approachAndPickup('agent_a','target');
  agents.releaseAgent('agent_a');
  const replacement=agents.reserveTarget('agent_b','target','pickup');
  expect(replacement.acquired).toBe(true);
  plan.resolve({pose:{position:[0,0,0]}});
  await expect(pending).resolves.toMatchObject({status:'pickup-blocked',reason:'ACTION_CANCELLED_OR_TARGET_REMOVED'});
  expect(system.navigateToPose).not.toHaveBeenCalled();
  expect(replacement.isCurrent()).toBe(true);
  replacement.release();
});
