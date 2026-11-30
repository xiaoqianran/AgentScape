import {describe,it,expect,vi} from 'vitest';
import {WorldAgentSystem,MAX_RUNTIME_AGENTS} from '../../modules/world/runtime/WorldAgentSystem.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {EntityCapabilityRegistry} from '../../modules/world/runtime/EntityCapabilityRegistry.js';
import {AgentTools} from '../../application/AgentTools.js';

function fixture(){
  const store=new ObjectStore(),entities=new EntityCapabilityRegistry();
  const add=(id,type='agent')=>{
    const record={id,assetId:type,manifest:{id:type,type,actions:['navigate']},active:true,state:{},object:{position:{toArray:()=>[0,0,0]},quaternion:{toArray:()=>[0,0,0,1]}}};
    store.add(id,record);entities.register({id,object:record.object,assetId:type,manifest:record.manifest,capabilities:type==='agent'?['agent','semantic']:['semantic']});
  };
  add('agent_a');add('agent_b');add('cup_01','cup');
  const runtime={store,entities,ready:true,physics:{getPosition:()=>[0,0,0],getRotation:()=>[0,0,0,1]},
    locomotion:{status:id=>({status:'idle',id})},interactions:{heldByAgent:()=>null},
    commands:{spawn:vi.fn(async(_asset,options)=>options.id||'agent_c'),remove:vi.fn(id=>id),navigate:vi.fn(async(id,target)=>({status:'arrived',id,target}))}};
  return {runtime,agents:new WorldAgentSystem(runtime)};
}
describe('WorldAgentSystem',()=>{
  it('lists stable agent identity, spawns only through the existing Runtime and enforces the shared cap',async()=>{
    const f=fixture();expect(f.agents.list().map(x=>x.id)).toEqual(['agent_a','agent_b']);
    await expect(f.agents.spawn({id:'agent_c',position:[1,0,0]})).resolves.toBe('agent_c');
    expect(f.runtime.commands.spawn).toHaveBeenCalledWith('agent',{id:'agent_c',position:[1,0,0],quaternion:[0,0,0,1],scale:1,signal:undefined});
    const many=Array.from({length:MAX_RUNTIME_AGENTS+1},(_,i)=>['x'+i,{manifest:{type:'agent'},active:true}]);
    for(const [id,record] of many)f.runtime.store.add(id,record);
    await expect(f.agents.spawn()).rejects.toMatchObject({code:'AGENT_LIMIT_REACHED'});
  });
  it('reserves a target exclusively, returns idempotent release and clears leases on agent/target removal',()=>{
    const f=fixture(),a=f.agents.reserveTarget('agent_a','cup_01','pickup');
    expect(a.acquired).toBe(true);
    expect(f.agents.reserveTarget('agent_b','cup_01','pickup')).toMatchObject({acquired:false,reason:'TARGET_RESERVED',owner:'agent_a'});
    expect(f.agents.reserveTarget('agent_a','cup_01','pickup')).toMatchObject({acquired:false,reason:'TARGET_ALREADY_RESERVED'});
    expect(a.release()).toBe(true);expect(a.release()).toBe(false);
    const b=f.agents.reserveTarget('agent_b','cup_01','interaction');expect(b.acquired).toBe(true);
    expect(f.agents.releaseTarget('cup_01')).toBe(true);
    expect(f.agents.reserveTarget('agent_a','cup_01','pickup').acquired).toBe(true);
    expect(f.agents.releaseAgent('agent_a')).toBe(1);
    expect(f.agents.status().reservations).toEqual([]);
    expect(()=>f.agents.reserveTarget('cup_01','agent_a')).toThrow('ACTOR_NOT_AGENT');
  });
  it('creates actor-bound tool contexts without duplicating Runtime or skill state',()=>{
    const runtime={skills:{definitions:()=>[],executionPolicy:()=>null,invoke:vi.fn(async()=>({success:true,result:'ok'})),events:{emit:vi.fn()},trace:{emit:vi.fn()}},events:{emit:vi.fn()}};
    const tools=new AgentTools(runtime,{actor:'agent_a',profile:'remote',source:'test'}),other=tools.forActor('agent_b');
    expect(other).not.toBe(tools);expect(other.runtime).toBe(runtime);
    expect(other).toMatchObject({actor:'agent_b',profile:'remote',source:'test'});
  });
});

it('rejects concurrent actions for the same actor and cannot reuse a stale lease after recreation',()=>{
  const {runtime,agents}=fixture();
  runtime.store.add('cup_02',{manifest:{type:'cup'},active:true});
  const first=agents.reserveTarget('agent_a','cup_01','pickup');
  expect(first.isCurrent()).toBe(true);
  expect(agents.reserveTarget('agent_a','cup_02','pickup')).toMatchObject({acquired:false,reason:'ACTOR_BUSY'});
  expect(()=>agents.assertAvailable('cup_01')).toThrow();
  expect(()=>agents.assertAvailable('cup_01',first)).not.toThrow();
  agents.releaseTarget('cup_01');
  runtime.store.delete('cup_01');
  runtime.store.add('cup_01',{manifest:{type:'cup'},active:true});
  const second=agents.reserveTarget('agent_b','cup_01','pickup');
  expect(first.isCurrent()).toBe(false);
  expect(first.release()).toBe(false);
  expect(second.isCurrent()).toBe(true);
  runtime.store.get('agent_b').active=false;
  expect(second.isCurrent()).toBe(false);
});

it('rejects reservations by inactive agents and for inactive targets',()=>{
  const f=fixture();
  f.runtime.store.get('agent_a').active=false;
  expect(f.agents.reserveTarget('agent_a','cup_01')).toMatchObject({acquired:false,reason:'ACTOR_INACTIVE'});
  f.runtime.store.get('cup_01').active=false;
  expect(f.agents.reserveTarget('agent_b','cup_01')).toMatchObject({acquired:false,reason:'TARGET_INACTIVE'});
  expect(f.agents.status().reservations).toEqual([]);
});
