import {describe,it,expect,vi} from 'vitest';
import {WorldNpcSystem} from '../../modules/world/runtime/WorldNpcSystem.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';

function fixture(count=12){
 const store=new ObjectStore(),active=new Map();
 const locomotion={
   isBusy:id=>active.has(id),
   cancelOwned:vi.fn((id,owner)=>{if(active.get(id)?.owner!==owner)return false;active.delete(id);return true;})
 };
 const world={store,ready:true,locomotion,assertWritable:()=>{},agents:{assertAvailable:()=>{},canSee:vi.fn(()=>({visible:false}))},
   physics:{getPosition:()=>[0,0,0]},commands:{navigate:vi.fn((id,target,{owner})=>new Promise(resolve=>active.set(id,{owner,resolve,target})))}};
 const npcs=new WorldNpcSystem(world);
 for(let i=0;i<count;i++){
   const id='actor_'+String(i).padStart(2,'0');
   store.add(id,{manifest:{type:'agent',actions:['navigate']},active:true});
   npcs.command({operation:'set',actorId:id,config:{goal:{kind:'patrol',waypoints:[[1,0,0]]},intervalTicks:6}});
 }
 return {world,npcs,active,locomotion};
}
describe('NPC scheduler admission and cancellation',()=>{
 it('limits decisions and concurrent routes, admits waiting actors fairly, and does not retry while a manual route is active',async()=>{
   const {world,npcs,active}=fixture();
   npcs.update();expect(active.size).toBe(4);
   npcs.update();expect(active.size).toBe(8);
   npcs.update();expect(active.size).toBe(8);
   const first=active.get('actor_00');
   active.delete('actor_00');first.resolve({status:'arrived'});await Promise.resolve();
   active.set('actor_00',{owner:null});
   npcs.update();expect(active.has('actor_08')).toBe(true);
   expect(world.commands.navigate.mock.calls.filter(([id])=>id==='actor_00')).toHaveLength(1);
 });
 it('discards late completion after actor deletion, ID reuse and reconfiguration',async()=>{
   const {world,npcs,active}=fixture(1);
   npcs.update();const old=active.get('actor_00');
   npcs.forget('actor_00');world.store.delete('actor_00');
   world.store.add('actor_00',{manifest:{type:'agent',actions:['navigate']},active:true});
   npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'patrol',waypoints:[[2,0,0],[3,0,0]]}}});
   npcs.update();old.resolve({status:'arrived'});await Promise.resolve();npcs.update();
   expect(npcs.status().actors[0]).toMatchObject({cursor:0,outcome:'idle',inFlight:true});
   expect(active.get('actor_00').target).toEqual([2,0,0]);
 });
 it('cancels only an owned action on reservation and ignores paused world mutations',()=>{
   const {world,npcs,active,locomotion}=fixture(1);
   world.mutationOwner='scene:edit';npcs.update();expect(active.size).toBe(0);
   world.mutationOwner=null;npcs.update();expect(active.size).toBe(1);
   world.agents.assertAvailable=()=>{throw new Error('TARGET_RESERVED');};
   npcs.update();expect(active.size).toBe(0);
   expect(locomotion.cancelOwned).toHaveBeenCalledTimes(1);
   expect(npcs.status().actors[0]).toMatchObject({outcome:'cancelled',inFlight:false});
 });
});

it('reuses the ordered NPC schedule until membership changes',()=>{
 const {npcs}=fixture(12);
 const before=npcs.entries();
 for(let i=0;i<100;i++)npcs.update();
 expect(npcs.entries()).toBe(before);
 npcs.forget('actor_00');
 expect(npcs.entries()).not.toBe(before);
 expect(npcs.entries().map(([id])=>id)).not.toContain('actor_00');
});

describe('NPC follow refresh while a route is in flight',()=>{
 it('replans a moved visible target within the decision budget and ignores the cancelled route reply',async()=>{
   const {world,npcs,active,locomotion}=fixture(1);
   world.store.add('leader',{manifest:{type:'agent',actions:['navigate']},active:true});
   let location=[0,0,8];
   world.agents.canSee.mockImplementation(()=>({visible:true,position:location}));
   npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'follow',targetId:'leader',distance:2},intervalTicks:6}});
   npcs.update();const previous=active.get('actor_00');expect(previous.target).toEqual([0,0,6]);
   location=[8,0,0];
   for(let i=0;i<6;i++)npcs.update();
   expect(locomotion.cancelOwned).toHaveBeenCalledWith('actor_00',previous.owner,'NPC_TARGET_MOVED');
   expect(active.size).toBe(0);
   npcs.update();expect(active.get('actor_00').target).toEqual([6,0,0]);
   previous.resolve({status:'arrived'});await Promise.resolve();npcs.update();
   expect(npcs.status().actors[0]).toMatchObject({inFlight:true,memory:{position:[8,0,0]}});
 });
 it('continues only toward remembered locations and stops an owned route when memory expires',()=>{
   const {world,npcs,active,locomotion}=fixture(1);
   world.store.add('leader',{manifest:{type:'agent',actions:['navigate']},active:true});
   world.agents.canSee.mockReturnValue({visible:true,position:[0,0,8]});
   npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'follow',targetId:'leader'},intervalTicks:6,memoryTicks:12}});
   npcs.update();const previous=active.get('actor_00');
   world.agents.canSee.mockReturnValue({visible:false,position:[50,0,50]});
   for(let i=0;i<6;i++)npcs.update();
   expect(active.get('actor_00')).toBe(previous);
   expect(npcs.status().actors[0].memory.position).toEqual([0,0,8]);
   for(let i=0;i<6;i++)npcs.update();
   expect(locomotion.cancelOwned).toHaveBeenCalledWith('actor_00',previous.owner,'NPC_MEMORY_EXPIRED');
   expect(active.size).toBe(0);expect(npcs.status().actors[0]).toMatchObject({memory:null,inFlight:false,outcome:'not-visible'});
 });
});

it('uses configured perception angles and retains legacy omnidirectional defaults',()=>{
 const {world,npcs}=fixture(1);
 world.store.add('leader',{manifest:{type:'agent',actions:['navigate']},active:true});
 npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'watch',targetId:'leader'},horizontalFov:120,verticalFov:90}});
 npcs.update();expect(world.agents.canSee).toHaveBeenLastCalledWith('actor_00','leader',{radius:12,horizontalFov:120,verticalFov:90});
 npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'watch',targetId:'leader'}}});
 npcs.update();expect(world.agents.canSee).toHaveBeenLastCalledWith('actor_00','leader',{radius:12,horizontalFov:360,verticalFov:180});
 expect(()=>npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'watch',targetId:'leader'},horizontalFov:361}})).toThrow();
});
