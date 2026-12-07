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

describe('durable multi-target NPC survey',()=>{
 it('rotates one bounded decision per target, retains only visible evidence and expires each memory independently',()=>{
   const {world,npcs}=fixture(1);
   for(const id of ['a','b','c'])world.store.add(id,{manifest:{type:'prop'},active:true});
   const samples={a:{visible:true,position:[1,0,0]},b:{visible:false,position:[99,0,0]},c:{visible:true,position:[3,0,0]}};
   world.agents.canSee.mockImplementation((_actor,target)=>samples[target]);
   npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'survey',targetIds:['a','b','c']},intervalTicks:6,memoryTicks:20}});
   npcs.update();
   expect(npcs.status().actors[0]).toMatchObject({cursor:1,memory:null,memories:[{targetId:'a',position:[1,0,0],ageTicks:0}]});
   for(let i=0;i<12;i++)npcs.update();
   expect(world.agents.canSee.mock.calls.map(([,target])=>target)).toEqual(['a','b','c']);
   expect(npcs.status().actors[0].memories).toEqual([{targetId:'a',position:[1,0,0],ageTicks:12},{targetId:'c',position:[3,0,0],ageTicks:0}]);
   samples.a={visible:false,position:[77,0,0]};
   for(let i=0;i<8;i++)npcs.update();
   expect(npcs.status().actors[0].memories).toEqual([{targetId:'c',position:[3,0,0],ageTicks:8}]);
   expect(world.commands.navigate).not.toHaveBeenCalled();
 });
 it('keeps survey evidence across save/restore and invalidates a deleted target identity',()=>{
   const {world,npcs}=fixture(1);
   world.store.add('a',{manifest:{type:'prop'},active:true});
   world.store.add('b',{manifest:{type:'prop'},active:true});
   world.agents.canSee.mockImplementation((_actor,target)=>({visible:target==='a',position:[1,0,0]}));
   npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'survey',targetIds:['a','b']},intervalTicks:6,memoryTicks:216000}});
   npcs.update();
   const snapshot=structuredClone(world.store.get('actor_00').npc);
   const reopened=new WorldNpcSystem(world);reopened.restore('actor_00',snapshot);
   expect(reopened.status().actors[0].memories).toEqual(snapshot.memories);
   for(let i=0;i<3601;i++){world.agents.canSee.mockReturnValue({visible:false,position:[999,0,0]});reopened.update();}
   expect(reopened.status().actors[0].memories).toEqual([{targetId:'a',position:[1,0,0],ageTicks:3601}]);
   reopened.forget('a');world.store.delete('a');world.store.add('a',{manifest:{type:'prop'},active:true});
   expect(reopened.status().actors[0].memories).toEqual([]);
   expect(()=>reopened.restore('actor_00',{...snapshot,memories:[{targetId:'unknown',position:[0,0,0],ageTicks:0}]})).toThrow();
 });
 it('rejects duplicate, self and missing targets before mutating any policy',()=>{
   const {world,npcs}=fixture(1);world.store.add('a',{manifest:{type:'prop'},active:true});
   const before=npcs.status();
   for(const targetIds of [['a','a'],['actor_00'],['missing']])
     expect(()=>npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'survey',targetIds}}})).toThrow();
   expect(()=>npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'follow',targetId:'a'},memoryTicks:216000}})).toThrow();
   expect(npcs.status()).toEqual(before);
 });
});

it('keeps the shared decision budget and round-robin fairness with 1000 scheduler-only observers',()=>{
 const {world,npcs}=fixture(0);
 world.store.add('marker',{manifest:{type:'prop'},active:true});
 for(let i=0;i<1000;i++){
   const actorId='survey_'+String(i).padStart(4,'0');
   world.store.add(actorId,{manifest:{type:'agent',actions:['navigate']},active:true});
   // Exercise the scheduler itself, not quadratic status serialization during
   // 1000 individual public mutations.
   npcs.restore(actorId,{config:{goal:{kind:'survey',targetIds:['marker']},intervalTicks:6},cursor:0,delay:0,memory:null,memories:[],outcome:'idle'});
 }
 const counts=new Map();
 world.agents.canSee.mockImplementation(actorId=>{
   counts.set(actorId,(counts.get(actorId)||0)+1);return {visible:true,position:[1,0,0]};
 });
 for(let i=0;i<1000;i++){
   const before=world.agents.canSee.mock.calls.length;
   npcs.update();
   expect(world.agents.canSee.mock.calls.length-before).toBeLessThanOrEqual(4);
 }
 expect(counts.size).toBe(1000);
 expect(new Set(counts.values())).toEqual(new Set([4]));
 expect(world.commands.navigate).not.toHaveBeenCalled();
});

it('ages survey memory while the managed observer is inactive and rejects expired persisted entries',()=>{
 const {world,npcs}=fixture(1);
 world.store.add('marker',{active:true});
 world.agents.canSee.mockReturnValue({visible:true,position:[1,0,0]});
 npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'survey',targetIds:['marker']},memoryTicks:216000}});
 npcs.update();
 const saved=structuredClone(world.store.get('actor_00').npc);
 saved.memories[0].ageTicks=215999;
 npcs.restore('actor_00',saved);
 world.store.get('actor_00').active=false;
 npcs.update();
 expect(npcs.status().actors[0].memories).toEqual([]);
 saved.memories[0].ageTicks=216000;
 expect(()=>npcs.restore('actor_00',saved)).toThrow();
});

it('cancels a follow route when its observed target is explicitly removed and never pursues a recycled ID from old memory',()=>{
 const {world,npcs,active,locomotion}=fixture(1);
 world.store.add('leader',{active:true});
 world.agents.canSee.mockReturnValue({visible:true,position:[0,0,8]});
 npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'follow',targetId:'leader'},intervalTicks:6}});
 npcs.update();const old=active.get('actor_00');
 npcs.forget('leader');world.store.delete('leader');world.store.add('leader',{active:true});
 world.agents.canSee.mockReturnValue({visible:false,position:[99,0,99]});
 npcs.update();
 expect(locomotion.cancelOwned).toHaveBeenCalledWith('actor_00',old.owner,'NPC_TARGET_REMOVED');
 expect(npcs.status().actors[0]).toMatchObject({inFlight:false,memory:null,outcome:'not-visible'});
 expect(world.commands.navigate).toHaveBeenCalledTimes(1);
});

describe('tiered NPC decision scheduling',()=>{
 function observers(count,scheduling){
   const {world,npcs}=fixture(0);
   world.store.add('marker',{active:true});
   for(let i=0;i<count;i++){
     const actorId='observer_'+String(i).padStart(4,'0');
     world.store.add(actorId,{manifest:{type:'agent',actions:['navigate']},active:true});
     npcs.restore(actorId,{config:{goal:{kind:'watch',targetId:'marker'},intervalTicks:6,scheduling:scheduling(i)},cursor:0,delay:0,memory:null,outcome:'idle'});
   }
   return {world,npcs};
 }
 it('gives foreground a larger service share, preserves global fairness and never exceeds the hard budget',()=>{
   const {world,npcs}=observers(96,i=>({kind:'priority',tier:i<8?'foreground':i<32?'normal':'background'}));
   const counts=new Map();
   world.agents.canSee.mockImplementation(id=>{counts.set(id,(counts.get(id)||0)+1);return {visible:false};});
   for(let t=0;t<1200;t++){
     const before=world.agents.canSee.mock.calls.length;
     npcs.update();
     expect(world.agents.canSee.mock.calls.length-before).toBe(4);
     const ids=world.agents.canSee.mock.calls.slice(before).map(([id])=>id);
     expect(new Set(ids).size).toBe(4);
   }
   const group=(start,end)=>Array.from({length:end-start},(_,i)=>counts.get('observer_'+String(start+i).padStart(4,'0'))||0);
   const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
   const high=group(0,8),normal=group(8,32),low=group(32,96);
   expect(counts.size).toBe(96);
   expect(Math.min(...low)).toBeGreaterThan(0);
   expect(mean(high)).toBeGreaterThan(mean(normal)*1.5);
   expect(mean(normal)).toBeGreaterThan(mean(low)*1.5);
 });
 it('borrows unused high-priority capacity without duplicate admissions',()=>{
   const {world,npcs}=observers(24,i=>({kind:'priority',tier:i<12?'foreground':'background'}));
   for(let i=0;i<12;i++)world.store.get('observer_'+String(i).padStart(4,'0')).active=false;
   for(let t=0;t<60;t++){
     const before=world.agents.canSee.mock.calls.length;npcs.update();
     const ids=world.agents.canSee.mock.calls.slice(before).map(([id])=>id);
     // 12 actors at a 6-tick cadence cannot use all 240 slots.
     expect(ids.length).toBeLessThanOrEqual(4);
     expect(new Set(ids).size).toBe(ids.length);
   }
   expect(world.agents.canSee.mock.calls).toHaveLength(120);
   for(let i=12;i<24;i++)expect(world.agents.canSee.mock.calls.filter(([id])=>id==='observer_'+String(i).padStart(4,'0'))).toHaveLength(10);
 });
 it('updates distance tiers from the physical focus, falls back safely on missing poses, and does not change observation evidence',()=>{
   const {world,npcs}=observers(3,()=>({kind:'distance',focusId:'marker',nearDistance:4,farDistance:8}));
   const positions=new Map([['marker',[0,0,0]],['observer_0000',[2,0,0]],['observer_0001',[6,0,0]],['observer_0002',[10,0,0]]]);
   world.physics.getPosition=id=>positions.get(id);
   const tiers=()=>npcs.status().actors.map(a=>a.effectiveTier);
   expect(tiers()).toEqual(['foreground','normal','background']);
   positions.set('marker',[10,0,0]);
   expect(tiers()).toEqual(['normal','foreground','foreground']);
   world.store.delete('marker');
   expect(tiers()).toEqual(['normal','normal','normal']);
   expect(world.agents.canSee).not.toHaveBeenCalled();
   expect(()=>npcs.restore('observer_0000',{...world.store.get('observer_0000').npc,
     config:{...world.store.get('observer_0000').npc.config,scheduling:{kind:'distance',focusId:'observer_0000',nearDistance:4,farDistance:8}}})).toThrow();
 });
 it('retains the cross-tier fairness lane even when importance changes each tick',()=>{
   const {world,npcs}=observers(120,()=>({kind:'distance',focusId:'marker',nearDistance:2,farDistance:8}));
   let tick=0;
   world.physics.getPosition=id=>id==='marker'?[0,0,0]:[(Number(id.slice(-4))+tick)%12,0,0];
   const counts=new Map();
   world.agents.canSee.mockImplementation(id=>{counts.set(id,(counts.get(id)||0)+1);return {visible:false};});
   for(tick=0;tick<1500;tick++)npcs.update();
   expect(counts.size).toBe(120);
 });
});

describe('NPC mission planning with live verification',()=>{
 const actorId='actor_00';
 const visit=(id,destinations,dependsOn=[])=>({id,kind:'visit',destinations,dependsOn});
 const observe=(id,targetId,dependsOn=[],maxAttempts=2)=>({id,kind:'observe',targetId,dependsOn,maxAttempts});
 const setup=(goals)=>{
   const f=fixture(1);
   f.world.store.add('marker',{active:true});
   let position=[0,0,0];f.world.physics.getPosition=()=>position;
   f.npcs.command({operation:'set',actorId,config:{goal:{kind:'mission',goals},intervalTicks:6}});
   return {...f,move:next=>{position=next;},progress:()=>f.npcs.status().actors[0].mission,
     settle:async result=>{const action=f.active.get(actorId);f.active.delete(actorId);action.resolve(result);await Promise.resolve();f.npcs.update();},
     advance:n=>{for(let i=0;i<n;i++)f.npcs.update();}};
 };
 it('rejects missing dependencies, cycles, duplicate IDs and invalid targets before replacing a policy',()=>{
   const {world,npcs}=fixture(1);const original=npcs.status();
   const invalid=[
     [visit('a',[[1,0,0]],['missing'])],
     [visit('a',[[1,0,0]],['b']),visit('b',[[2,0,0]],['a'])],
     [visit('a',[[1,0,0]]),visit('a',[[2,0,0]])],
     [observe('a','missing')],
     [observe('a',actorId)]
   ];
   for(const goals of invalid)expect(()=>npcs.command({operation:'set',actorId,config:{goal:{kind:'mission',goals}}})).toThrow();
   expect(npcs.status()).toEqual(original);
 });
 it('replans after a false arrived receipt, verifies a real alternative, then releases the dependent observation',async()=>{
   const f=setup([observe('inspect','marker',['arrive']),visit('arrive',[[2,0,0],[4,0,0]])]);
   f.npcs.update();expect(f.active.get(actorId).target).toEqual([2,0,0]);
   expect(f.world.agents.canSee).not.toHaveBeenCalled();
   await f.settle({status:'arrived',position:[2,0,0]});
   expect(f.progress().goals.find(g=>g.id==='arrive')).toMatchObject({status:'ready',failedAttempts:1,lastFailure:'position-unverified'});
   f.advance(60);expect(f.active.get(actorId).target).toEqual([4,0,0]);
   f.move([4,0,0]);await f.settle({status:'arrived'});
   expect(f.progress().goals.find(g=>g.id==='arrive')).toMatchObject({status:'completed',evidence:{kind:'visit',destinationIndex:1,position:[4,0,0]}});
   f.world.agents.canSee.mockReturnValue({visible:true,position:[4,0,-1]});f.advance(6);
   expect(f.progress()).toMatchObject({status:'completed',goals:[{id:'inspect',status:'completed',evidence:{kind:'observe',targetId:'marker',position:[4,0,-1]}},{id:'arrive',status:'completed'}]});
   f.advance(500);expect(f.world.commands.navigate).toHaveBeenCalledTimes(2);expect(f.world.agents.canSee).toHaveBeenCalledTimes(1);
 });
 it('continues independent goals after exhausting alternatives and never executes blocked descendants',async()=>{
   const f=setup([visit('bad',[[2,0,0]]),observe('blocked','marker',['bad']),visit('independent',[[0,0,0]])]);
   f.npcs.update();await f.settle({status:'unreachable'});
   f.advance(60);
   expect(f.progress()).toMatchObject({status:'failed',goals:[{id:'bad',status:'failed'},{id:'blocked',status:'blocked'},{id:'independent',status:'completed'}]});
   expect(f.world.agents.canSee).not.toHaveBeenCalled();
   f.advance(500);expect(f.world.commands.navigate).toHaveBeenCalledTimes(1);
 });
 it('bounds observation retries, never accepts hidden coordinates and preserves mission progress across restore',()=>{
   const f=setup([observe('see','marker',[],2)]);
   f.world.agents.canSee.mockReturnValue({visible:false,position:[99,0,99]});
   f.npcs.update();
   const snapshot=structuredClone(f.world.store.get(actorId).npc);
   const reopened=new WorldNpcSystem(f.world);reopened.restore(actorId,snapshot);
   expect(reopened.status().actors[0].mission).toEqual(f.progress());
   for(let i=0;i<120;i++)reopened.update();
   expect(reopened.status().actors[0].mission).toMatchObject({status:'failed',goals:[{status:'failed',failedAttempts:2,evidence:null,lastFailure:'not-visible'}]});
   expect(f.world.agents.canSee).toHaveBeenCalledTimes(2);
 });
 it('does not charge a manually interrupted route as a failed attempt or accept its late receipt',async()=>{
   const f=setup([visit('arrive',[[2,0,0]])]);
   f.npcs.update();const old=f.active.get(actorId);
   f.world.agents.assertAvailable=()=>{throw new Error('TARGET_RESERVED');};f.npcs.update();
   old.resolve({status:'arrived'});await Promise.resolve();f.advance(12);
   expect(f.progress().goals[0]).toMatchObject({status:'ready',failedAttempts:0,evidence:null});
   f.world.agents.assertAvailable=()=>{};f.npcs.update();
   expect(f.active.get(actorId).target).toEqual([2,0,0]);
 });
});

it('does not bind a pending observation mission to a new object reusing a deleted target ID',()=>{
 const {world,npcs}=fixture(1);
 world.store.add('signal',{active:true});
 npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'mission',goals:[
   {id:'observe',kind:'observe',targetId:'signal'},{id:'visit',kind:'visit',destinations:[[0,0,0]],dependsOn:['observe']}
 ]}}});
 npcs.forget('signal');world.store.delete('signal');world.store.add('signal',{active:true});
 world.agents.canSee.mockReturnValue({visible:true,position:[0,0,-1]});
 for(let i=0;i<120;i++)npcs.update();
 expect(npcs.status().actors[0].mission).toMatchObject({status:'failed',goals:[
   {id:'observe',status:'failed',lastFailure:'target-removed',evidence:null},{id:'visit',status:'blocked'}
 ]});
 expect(world.agents.canSee).not.toHaveBeenCalled();
 const reopened=new WorldNpcSystem(world);
 reopened.restore('actor_00',structuredClone(world.store.get('actor_00').npc));
 expect(reopened.status().actors[0].mission).toEqual(npcs.status().actors[0].mission);
});

it('bounds a hanging route and observation backend failures without accepting a late result',async()=>{
 const {world,npcs,active}=fixture(1);
 world.store.add('signal',{active:true});
 npcs.command({operation:'set',actorId:'actor_00',config:{goal:{kind:'mission',goals:[
   {id:'arrive',kind:'visit',destinations:[[1,0,0],[2,0,0]]},
   {id:'see',kind:'observe',targetId:'signal',maxAttempts:2}
 ]},intervalTicks:6}});
 world.agents.canSee.mockImplementation(()=>{throw Error('physics unavailable');});
 npcs.update();const old=active.get('actor_00');
 for(let i=0;i<3600;i++)npcs.update();
 const state=()=>npcs.status().actors[0].mission;
 expect(state().goals[0]).toMatchObject({failedAttempts:1,lastFailure:'timeout'});
 expect(active.size).toBe(0);
 old.resolve({status:'arrived'});await Promise.resolve();
 for(let i=0;i<60;i++)npcs.update();
 expect(world.agents.canSee).toHaveBeenCalledTimes(1);
 for(let i=0;i<60;i++)npcs.update();
 expect(active.get('actor_00').target).toEqual([2,0,0]);
 world.physics.getPosition=()=>[2,0,0];
 const next=active.get('actor_00');active.delete('actor_00');next.resolve({status:'arrived'});await Promise.resolve();npcs.update();
 for(let i=0;i<126;i++)npcs.update();
 expect(state()).toMatchObject({status:'failed',goals:[
   {id:'arrive',status:'completed',failedAttempts:1},{id:'see',status:'failed',failedAttempts:2,lastFailure:'error',evidence:null}
 ]});
 expect(world.agents.canSee).toHaveBeenCalledTimes(2);
});

describe('mission semantic articulation admission and physical verification',()=>{
 const actorId='actor_00';
 const setup=()=>{
   const f=fixture(1),{world,npcs}=f;
   const manifest={id:'adjustable-panel',type:'prop',actions:['deploy','retract'],parts:{panel:{joint:{type:'prismatic'},actions:['deploy','retract'],targets:{deploy:.6,retract:0}}}};
   world.store.add('panel',{manifest,active:true,state:{}});
   let coordinate=0,resolve=null,lease=null;
   world.agents.reserveTarget=vi.fn((actorId,targetId)=>lease?{acquired:false,reason:'TARGET_RESERVED'}:(lease={acquired:true,actorId,targetId,isCurrent:()=>lease!==null,release:()=>{lease=null;}}));
   world.agents.assertAvailable=(id,reservation)=>{if(lease&&reservation!==lease)throw Error('TARGET_RESERVED');};
   world.physics.getArticulationState=(_id,_part,{target}={})=>({jointType:'prismatic',coordinate,target,error:Math.abs(coordinate-target),tolerance:.03});
   world.interactions={articulationTasks:new Map(),cancelOwnedArticulation:vi.fn()};
   world.commands.approachAndInteract=vi.fn(()=>new Promise(r=>resolve=r));
   return {...f,setCoordinate:v=>{coordinate=v;},settle:async r=>{resolve(r);await Promise.resolve();npcs.update();},lease:()=>lease,
     start:(action='deploy',partName)=>npcs.command({operation:'set',actorId,config:{goal:{kind:'mission',goals:[{id:'deploy',kind:'actuate',targetId:'panel',action,...(partName?{partName}:{}),maxAttempts:2}]},intervalTicks:6}}),
     progress:()=>npcs.status().actors[0].mission};
 };
 it('discovers a declared nonstandard action and rejects unsupported or ambiguous actions before mutation',()=>{
   const f=setup();const before=f.npcs.status();
   expect(()=>f.start('inspect')).toThrow();expect(f.npcs.status()).toEqual(before);
   const manifest=f.world.store.get('panel').manifest;manifest.parts.other=structuredClone(manifest.parts.panel);
   expect(()=>f.start()).toThrow();expect(f.npcs.status()).toEqual(before);
   f.start('deploy','panel');f.npcs.update();expect(f.world.commands.approachAndInteract).toHaveBeenCalledWith(actorId,'panel','deploy',expect.objectContaining({partName:'panel',reservation:f.lease(),owner:expect.any(Object)}));
 });
 it('does not cancel its own reservation and rejects a successful receipt if the current joint is wrong',async()=>{
   const f=setup();f.start();f.npcs.update();
   for(let i=0;i<12;i++)f.npcs.update();
   expect(f.npcs.status().actors[0].inFlight).toBe(true);
   expect(f.world.commands.approachAndInteract).toHaveBeenCalledTimes(1);
   const result={status:'action-completed',targetReached:true,settled:true,id:'panel',partName:'panel',action:'deploy',target:.6};
   await f.settle(result);
   expect(f.progress().goals[0]).toMatchObject({status:'ready',failedAttempts:1,lastFailure:'action-unverified',evidence:null});
   expect(f.lease()).toBeNull();
   for(let i=0;i<60;i++)f.npcs.update();
   f.setCoordinate(.6);await f.settle(result);
   expect(f.progress()).toMatchObject({status:'completed',goals:[{evidence:{kind:'actuate',targetId:'panel',partName:'panel',action:'deploy',coordinate:.6,target:.6,settled:true}}]});
   expect(f.lease()).toBeNull();
 });
 it('cancels only its own operation and ignores late completion after policy removal',async()=>{
   const f=setup();f.start();f.npcs.update();
   const options=f.world.commands.approachAndInteract.mock.calls[0][3];
   f.npcs.command({operation:'remove',actorId});
   expect(options.signal.aborted).toBe(true);
   expect(f.world.interactions.cancelOwnedArticulation).toHaveBeenCalledWith('panel','panel',options.owner,'NPC_REMOVED');
   expect(f.lease()).toBeNull();
   f.setCoordinate(.6);await f.settle({status:'action-completed',targetReached:true,settled:true});
   expect(f.npcs.status().actors).toEqual([]);
 });
});
