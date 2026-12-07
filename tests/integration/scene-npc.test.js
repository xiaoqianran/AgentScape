import {verifyNpcReplay,replayNpcAt,diffNpcReplay} from '../../modules/world/runtime/NpcReplayJournal.js';
import * as THREE from 'three';
import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {createSession} from '../../application/createSession.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';

async function fixture(){
 const f=createSession(null,{environmentFactory:()=>createBlankWorld({id:'npc-test'})});
 await f.world.init();return f;
}
const patrol=(waypoints)=>({goal:{kind:'patrol',waypoints,dwellTicks:60},intervalTicks:6,speed:2});
const set=(f,actorId,config)=>f.scene.npc({operation:'set',actorId,config});
const add=(f,id,position)=>f.scene.addModel({id,asset:'builtin://agent',position});
const status=async(f)=>(await f.scene.npc({operation:'status'})).value.actors;
const step=async(f,steps)=>f.scene.npc({operation:'step',steps});
const pos=(f,id)=>f.world.physics.getPosition(id);
const close=f=>{f.scene.close();f.world.dispose();};
describe('NPC fixed-step autonomy',()=>{
 it('walks real Rapier/Recast routes on the shared clock and preserves patrol cursor across restore',async()=>{
   const f=await fixture();
   try{
     await add(f,'patroller',[0,0,0]);
     await f.world.navigation.ensureCurrent();
     const initial=f.world.simulation.tick,revision=f.scene.getRevision(),requestId=randomUUID();
     const request={operation:'set',actorId:'patroller',config:patrol([[3,0,0],[3,0,3]])};
     const first=await f.scene.npc(request,{requestId,expectedRevision:revision});
     expect(await f.scene.npc(request,{requestId,expectedRevision:revision})).toEqual(first);
     expect(first.mutation).toBe('committed');
     const advanced=await step(f,140);
     expect(advanced.value.advanced).toBe(140);
     expect(f.world.simulation.tick).toBe(initial+140);
     expect(pos(f,'patroller')[0]).toBeGreaterThan(2.5);
     expect((await status(f))[0]).toMatchObject({cursor:1,outcome:'arrived',inFlight:false});
     const saved=f.world.snapshot(),before=(await status(f))[0];
     await f.world.restore(saved);
     expect((await status(f))[0]).toEqual(before);
     for(let i=0;i<30;i++){
       await step(f,12);
       const actor=(await status(f))[0];
       if(actor.cursor===0&&actor.outcome==='arrived'&&!actor.inFlight)break;
     }
     expect((await status(f))[0]).toMatchObject({cursor:0,outcome:'arrived',inFlight:false});
     expect(pos(f,'patroller')[2]).toBeGreaterThan(2.5);
   }finally{close(f);}
 },30000);
 it('does not cancel a manual route when removing an NPC whose route was replaced',async()=>{
   const f=await fixture();
   try{
     await add(f,'patroller',[0,0,0]);await f.world.navigation.ensureCurrent();
     await set(f,'patroller',patrol([[8,0,0]]));await step(f,24);
     expect((await status(f))[0].inFlight).toBe(true);
     const manual=f.world.commands.navigate('patroller',[0,0,4],{speed:2});
     await f.scene.npc({operation:'remove',actorId:'patroller'});
     expect(await status(f)).toEqual([]);
     await step(f,240);
     expect(await manual).toMatchObject({status:'arrived'});
     expect(pos(f,'patroller')[2]).toBeGreaterThan(3.5);
   }finally{close(f);}
 },30000);
 it('keeps last physically visible position, expires memory, and does not read hidden pose',async()=>{
   const f=await fixture();
   try{
     await add(f,'watcher',[0,0,0]);await add(f,'target',[0,0,-3]);
     await set(f,'watcher',{goal:{kind:'watch',targetId:'target'},intervalTicks:6,memoryTicks:24,radius:6});
     await step(f,1);
     const first=(await status(f))[0];
     expect(first.outcome).toBe('observed');expect(first.memory.position[2]).toBeCloseTo(-3,1);
     await f.scene.setTransform({id:'target',transform:{position:[10,0,0]}});
     await step(f,7);
     const lost=(await status(f))[0];
     expect(lost.outcome).toBe('not-visible');expect(lost.memory.position).toEqual(first.memory.position);
     await step(f,24);expect((await status(f))[0].memory).toBeNull();
     expect(pos(f,'watcher')[0]).toBeCloseTo(0,1);
   }finally{close(f);}
 });
 it('follows using physical perception and navigates to a stand-off rather than teleporting',async()=>{
   const f=await fixture();
   try{
     await add(f,'follower',[0,0,0]);await add(f,'leader',[0,0,-5]);
     await f.world.navigation.ensureCurrent();
     await set(f,'follower',{goal:{kind:'follow',targetId:'leader',distance:2},intervalTicks:6,speed:2});
     await step(f,1);
     expect((await status(f))[0]).toMatchObject({inFlight:true,outcome:'observed'});
     expect(Math.abs(pos(f,'follower')[2])).toBeLessThan(.1);
     for(let i=0;i<30;i++){
       await step(f,12);
       if((await status(f))[0].outcome==='holding')break;
     }
     const gap=Math.abs(pos(f,'follower')[2]-pos(f,'leader')[2]);
     expect(gap).toBeGreaterThan(1.5);expect(gap).toBeLessThan(2.4);
   }finally{close(f);}
 },30000);
 it('rejects invalid actor, self target, invalid saved state and stale revision without mutation',async()=>{
   const f=await fixture();
   try{
     await add(f,'actor',[0,0,0]);
     await expect(set(f,'missing',patrol([[1,0,0]]))).rejects.toMatchObject({code:'NPC_ACTOR_NOT_NAVIGABLE'});
     await expect(set(f,'actor',{goal:{kind:'watch',targetId:'actor'}})).rejects.toMatchObject({code:'NPC_TARGET_INVALID'});
     await set(f,'actor',patrol([[1,0,0]]));
     await expect(f.scene.npc({operation:'remove',actorId:'actor'},{expectedRevision:0})).rejects.toMatchObject({code:'REVISION_CONFLICT'});
     const before=await status(f),bad=f.world.snapshot();
     bad.objects.find(o=>o.id==='actor').npc.cursor=31;
     await expect(f.world.restore(bad)).rejects.toThrow();
     expect(await status(f)).toEqual(before);
     await f.scene.remove({id:'actor'});expect(await status(f)).toEqual([]);
     await f.scene.history({operation:'undo'});expect(await status(f)).toEqual(before);
   }finally{close(f);}
 });
});

it('replans a real moving leader using observed positions during an active follow route',async()=>{
 const f=await fixture();
 try{
   await add(f,'follower',[0,0,0]);await add(f,'leader',[0,0,-7]);
   await f.world.navigation.ensureCurrent();
   await set(f,'follower',{goal:{kind:'follow',targetId:'leader',distance:2},intervalTicks:6,speed:2,radius:20});
   await step(f,12);
   expect((await status(f))[0].inFlight).toBe(true);
   await f.scene.setTransform({id:'leader',transform:{position:[6,0,0]}});
   await step(f,24);
   const moved=(await status(f))[0];
   expect(moved.memory.position[0]).toBeCloseTo(6,1);
   for(let i=0;i<40;i++){
     await step(f,12);
     if((await status(f))[0].outcome==='holding')break;
   }
   const a=pos(f,'follower'),b=pos(f,'leader'),gap=Math.hypot(a[0]-b[0],a[2]-b[2]);
   expect(a[0]).toBeGreaterThan(3);
   expect(gap).toBeGreaterThan(1.5);expect(gap).toBeLessThan(2.4);
 }finally{close(f);}
},30000);

async function portalFixture(){
 const f=createSession(null,{environmentFactory:()=>{
   const root=new THREE.Group(),colliders=[];
   for(const x of [-8,0,8]){
     const mesh=new THREE.Mesh(new THREE.BoxGeometry(5,.2,6));mesh.position.set(x,-.1,0);root.add(mesh);
     colliders.push({shape:'box',halfExtents:[2.5,.1,3],translation:[x,-.1,0]});
   }
   return {id:'npc-portal-islands',root,colliders,navigationColliders:colliders,
     portals:[{id:'first',entry:[-8,0,0],exit:[0,0,0]},{id:'second',entry:[1,0,0],exit:[8,0,0]}],
     dispose(){root.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});}};
 }});
 await f.world.init();return f;
}

it('executes two portal legs and real walks as a fixed-step patrol without marking planning as arrival',async()=>{
 const f=await portalFixture();
 try{
   await add(f,'explorer',[-9,.05,0]);await f.world.navigation.ensureCurrent();
   const traversals=[];f.world.events.on('portal.traversed',value=>traversals.push(value));
   await set(f,'explorer',{goal:{kind:'patrol',waypoints:[[9,0,0]],dwellTicks:600},intervalTicks:6,speed:2});
   for(let i=0;i<80;i++){await step(f,12);if((await status(f))[0].outcome==='arrived')break;}
   expect((await status(f))[0]).toMatchObject({outcome:'arrived',inFlight:false});
   expect(traversals.map(r=>r.portalId)).toEqual(['first','second']);
   expect(traversals.every(r=>r.physicsVerified&&r.walked===false)).toBe(true);
   expect(pos(f,'explorer')[0]).toBeGreaterThan(8.7);
 }finally{close(f);}
},30000);

it('does not resume a planned portal patrol after a replacement manual route',async()=>{
 const f=await portalFixture();
 try{
   await add(f,'explorer',[-9,.05,0]);await f.world.navigation.ensureCurrent();
   await set(f,'explorer',{goal:{kind:'patrol',waypoints:[[9,0,0]],dwellTicks:600},intervalTicks:60,speed:2});
   let release,entered=false;
   const original=f.world.portals.planRoute.bind(f.world.portals);
   f.world.portals.planRoute=async(...args)=>{entered=true;await new Promise(resolve=>{release=resolve;});return original(...args);};
   for(let i=0;i<20&&!entered;i++)await step(f,1);
   expect(entered).toBe(true);
   const manual=f.world.commands.navigate('explorer',[-9,0,1],{speed:2});
   release();await step(f,20);
   expect((await status(f))[0]).toMatchObject({outcome:'cancelled',inFlight:false});
   await step(f,30);
   expect(await manual).toMatchObject({status:'arrived'});
   expect(pos(f,'explorer')[0]).toBeLessThan(-7);
 }finally{close(f);}
},30000);

it('persists directional perception and rejects targets behind an NPC without inventing memory',async()=>{
 const f=await fixture();
 try{
   await add(f,'observer',[0,0,0]);await add(f,'target',[0,0,3]);
   await set(f,'observer',{goal:{kind:'watch',targetId:'target'},horizontalFov:90,verticalFov:90,intervalTicks:6});
   await step(f,1);
   expect((await status(f))[0]).toMatchObject({outcome:'not-visible',memory:null});
   await f.world.restore(f.world.snapshot());
   expect((await status(f))[0].config).toMatchObject({horizontalFov:90,verticalFov:90});
   await f.scene.setTransform({id:'target',transform:{position:[0,0,-3]}});
   await step(f,7);
   expect((await status(f))[0]).toMatchObject({outcome:'observed',memory:{position:[expect.any(Number),expect.any(Number),expect.any(Number)]}});
 }finally{close(f);}
});

it('restores independently observed survey targets from a real Runtime checkpoint without following hidden positions',async()=>{
 const f=await fixture();
 try{
   await add(f,'observer',[0,0,0]);await add(f,'target_a',[-3,0,-3]);await add(f,'target_b',[3,0,-3]);
   await set(f,'observer',{goal:{kind:'survey',targetIds:['target_a','target_b']},intervalTicks:6,memoryTicks:6000,radius:8});
   await step(f,7);
   const seen=(await status(f))[0];
   expect(seen.memories.map(m=>m.targetId)).toEqual(['target_a','target_b']);
   const first=seen.memories[0].position;
   await f.scene.setTransform({id:'target_a',transform:{position:[12,0,0]}});
   await step(f,12);
   const before=(await status(f))[0];
   expect(before.memories.find(m=>m.targetId==='target_a').position).toEqual(first);
   expect(before.memories.find(m=>m.targetId==='target_a').ageTicks).toBeGreaterThan(0);
   const checkpoint=f.world.snapshot();
   await f.world.restore(checkpoint);
   expect((await status(f))[0]).toEqual(before);
   await step(f,12);
   expect((await status(f))[0].memories.find(m=>m.targetId==='target_a').position).toEqual(first);
   expect(Math.hypot(...pos(f,'observer'))).toBeLessThan(.1);
 }finally{close(f);}
},30000);

it('classifies a moving physical focus and restores the distance policy without using it as perception evidence',async()=>{
 const f=await fixture();
 try{
   await add(f,'observer',[0,0,0]);await add(f,'focus',[2,0,0]);await add(f,'target',[0,0,-4]);
   const config={goal:{kind:'survey',targetIds:['target']},intervalTicks:60,memoryTicks:600,
     scheduling:{kind:'distance',focusId:'focus',nearDistance:3,farDistance:7}};
   await set(f,'observer',config);
   await step(f,1);
   const before=(await status(f))[0];
   expect(before).toMatchObject({effectiveTier:'foreground',memories:[{targetId:'target'}]});
   await f.scene.setTransform({id:'focus',transform:{position:[10,0,0]}});
   await step(f,1);
   const after=(await status(f))[0];
   expect(after.effectiveTier).toBe('background');
   expect(after.memories[0].position).toEqual(before.memories[0].position);
   expect(after.memories[0].ageTicks).toBe(before.memories[0].ageTicks+1);
   await expect(set(f,'observer',{...config,scheduling:{...config.scheduling,focusId:'observer'}})).rejects.toMatchObject({code:'NPC_FOCUS_INVALID'});
   await expect(set(f,'observer',{...config,scheduling:{...config.scheduling,nearDistance:8}})).rejects.toThrow();
   expect((await status(f))[0]).toEqual(after);
   const checkpoint=f.world.snapshot();await f.world.restore(checkpoint);
   expect((await status(f))[0]).toEqual(after);
   expect(pos(f,'observer')[0]).toBeCloseTo(0,1);
 }finally{close(f);}
},30000);

it('recovers from a real unreachable visit, restores completed evidence and observes the dependent target',async()=>{
 const f=await fixture();
 try{
   await add(f,'explorer',[0,0,0]);await add(f,'beacon',[0,0,-5]);await f.world.navigation.ensureCurrent();
   const goals=[
     {id:'inspect',kind:'observe',targetId:'beacon',dependsOn:['reach']},
     {id:'reach',kind:'visit',destinations:[[0,2,0],[0,0,-3]],tolerance:.4},
     {id:'return',kind:'visit',destinations:[[0,0,0]],dependsOn:['inspect'],tolerance:.4}
   ];
   // The closer suspended point cannot be reached by a ground navigation endpoint.
   await set(f,'explorer',{goal:{kind:'mission',goals},intervalTicks:6,speed:2,radius:4});
   let recovered=false;
   for(let i=0;i<100;i++){
     await step(f,6);const progress=(await status(f))[0].mission;
     if(progress.goals[1].status==='completed'){
       expect(progress.goals[1]).toMatchObject({failedAttempts:1,evidence:{kind:'visit',destinationIndex:1}});
       const before=(await status(f))[0];
       await f.world.restore(f.world.snapshot());expect((await status(f))[0]).toEqual(before);
       recovered=true;break;
     }
   }
   expect(recovered).toBe(true);
   for(let i=0;i<100;i++){await step(f,6);if((await status(f))[0].mission.status!=='running')break;}
   const final=(await status(f))[0].mission;
   expect(final).toMatchObject({status:'completed',goals:[{id:'inspect',status:'completed',evidence:{kind:'observe',targetId:'beacon'}},
     {id:'reach',status:'completed',failedAttempts:1},{id:'return',status:'completed'}]});
   expect(Math.hypot(...pos(f,'explorer'))).toBeLessThan(.5);
   const saved=f.world.snapshot();const after=(await status(f))[0];await f.world.restore(saved);
   await step(f,120);expect((await status(f))[0].mission).toEqual(after.mission);
 }finally{close(f);}
},30000);

it('executes a mission over two verified portal legs and refuses a geometrically impossible saved completion',async()=>{
 const f=await portalFixture();
 try{
   await add(f,'explorer',[-9,.05,0]);await f.world.navigation.ensureCurrent();
   const traversals=[];f.world.events.on('portal.traversed',r=>traversals.push(r));
   await set(f,'explorer',{goal:{kind:'mission',goals:[{id:'cross',kind:'visit',destinations:[[9,0,0]],tolerance:.4}]},intervalTicks:6,speed:2});
   for(let i=0;i<100;i++){await step(f,12);if((await status(f))[0].mission.status!=='running')break;}
   const state=(await status(f))[0];
   expect(state.mission).toMatchObject({status:'completed',goals:[{status:'completed',evidence:{kind:'visit',destinationIndex:0}}]});
   expect(traversals.map(r=>r.portalId)).toEqual(['first','second']);
   expect(traversals.every(r=>r.physicsVerified&&r.walked===false)).toBe(true);
   expect(pos(f,'explorer')[0]).toBeGreaterThan(8.6);
   const bad=f.world.snapshot();bad.objects.find(o=>o.id==='explorer').npc.missionProgress[0].evidence.position=[-9,0,0];
   await expect(f.world.restore(bad)).rejects.toThrow();
   expect((await status(f))[0]).toEqual(state);
 }finally{close(f);}
},30000);

it('executes a mission through real prismatic and revolute joint targets with dependency evidence',async()=>{
 const f=await fixture();
 try{
   await add(f,'explorer',[-2,0,1.5]);
   await f.world.spawn('industrial_cabinet',{id:'station',position:[0,0,-2.5]});
   await f.world.navigation.ensureCurrent();
   await set(f,'explorer',{goal:{kind:'mission',goals:[
     {id:'open_slide',kind:'actuate',targetId:'station',partName:'upper_drawer',action:'open'},
     {id:'close_slide',kind:'actuate',targetId:'station',partName:'upper_drawer',action:'close',dependsOn:['open_slide']},
     {id:'open_hinge',kind:'actuate',targetId:'station',partName:'left_door',action:'open',dependsOn:['close_slide']}
   ]},intervalTicks:30,speed:2});
   for(let i=0;i<300;i++){await step(f,12);if((await status(f))[0].mission.status!=='running')break;}
   const state=(await status(f))[0];
   expect(state.mission,JSON.stringify(state.mission)).toMatchObject({status:'completed',goals:[
     {status:'completed',evidence:{kind:'actuate',jointType:'prismatic',target:.45,settled:true}},
     {status:'completed',evidence:{kind:'actuate',jointType:'prismatic',target:0,settled:true}},
     {status:'completed',evidence:{kind:'actuate',jointType:'revolute',target:-1.3,settled:true}}
   ]});
   expect(f.world.physics.getArticulationState('station','upper_drawer').coordinate).toBeCloseTo(0,1);
   expect(f.world.physics.getArticulationState('station','left_door').coordinate).toBeCloseTo(-1.3,1);
   expect(f.world.agents.status().reservations).toEqual([]);
   expect(f.world.physics.articulationPenetrations('station','left_door',{refresh:true})).toEqual([]);
   const saved=f.world.snapshot();await f.world.restore(saved);
   expect((await status(f))[0].mission).toEqual(state.mission);
 }finally{close(f);}
},30000);

it('stops an owned real joint motor when its NPC policy is removed without cancelling a different joint task',async()=>{
 const f=await fixture();
 try{
   await add(f,'explorer',[-2,0,1.5]);
   await f.world.spawn('industrial_cabinet',{id:'station',position:[0,0,-2.5]});
   await f.world.spawn('industrial_cabinet',{id:'other',position:[6,0,3]});
   await f.world.navigation.ensureCurrent();
   await set(f,'explorer',{goal:{kind:'mission',goals:[{id:'open',kind:'actuate',targetId:'station',partName:'upper_drawer',action:'open'}]},intervalTicks:6,speed:2});
   let owned;
   for(let i=0;i<700;i++){await step(f,1);owned=f.world.interactions.articulationTasks.get('station:upper_drawer');if(owned?.owner)break;}
   expect(owned?.owner).toBeTruthy();
   expect(f.world.agents.status().reservations).toMatchObject([{actorId:'explorer',targetId:'station'}]);
   f.world.interactions.setArticulationAction('other','open',{partName:'upper_drawer'});
   const unrelated=f.world.interactions.articulationTasks.get('other:upper_drawer');
   const before=f.world.physics.getArticulationState('station','upper_drawer').coordinate;
   await f.scene.npc({operation:'remove',actorId:'explorer'});
   expect(await status(f)).toEqual([]);
   expect(f.world.interactions.articulationTasks.has('station:upper_drawer')).toBe(false);
   expect(f.world.interactions.articulationTasks.get('other:upper_drawer')).toBe(unrelated);
   expect(f.world.agents.status().reservations).toEqual([]);
   await step(f,240);
   expect(f.world.physics.getArticulationState('station','upper_drawer').coordinate).toBeCloseTo(before,1);
   expect(f.world.physics.getArticulationState('other','upper_drawer').coordinate).toBeCloseTo(.45,1);
   expect(f.world.store.get('station').state.partTargets?.upper_drawer).toBeUndefined();
 }finally{close(f);}
},30000);

it('picks up a specific payload, carries it along a physical route, restores while holding it and places it on a verified surface',async()=>{
 const f=await fixture();
 try{
   await add(f,'porter',[-3,0,1]);
   await f.world.spawn('cup',{id:'payload',position:[-2,.05,0]});
   await f.world.spawn('table',{id:'destination',position:[3,0,0]});
   await f.world.navigation.ensureCurrent();
   const goals=[
     {id:'collect',kind:'pickup',targetId:'payload'},
     {id:'transport',kind:'visit',carrying:'payload',destinations:[[0,0,2]],dependsOn:['collect'],tolerance:.4},
     {id:'deliver',kind:'place',targetId:'destination',objectId:'payload',surfaceId:'top',dependsOn:['transport']}
   ];
   await set(f,'porter',{goal:{kind:'mission',goals},intervalTicks:30,speed:2});
   let collected=false;
   for(let i=0;i<300;i++){
     await step(f,6);const current=(await status(f))[0];
     if(current.mission.goals[0].status==='completed'){
       expect(current.mission.goals[0].evidence).toMatchObject({kind:'pickup',carry:{objectId:'payload',attachment:'kinematic-anchor',graspVerified:false}});
       expect(f.world.interactions.heldByAgent('porter')).toBe('payload');
       const saved=f.world.snapshot();await f.world.restore(saved);
       expect(f.world.interactions.heldByAgent('porter')).toBe('payload');
       expect((await status(f))[0].mission).toEqual(current.mission);
       collected=true;break;
     }
     if(current.mission.status==='failed')break;
   }
   expect(collected,JSON.stringify((await status(f))[0])).toBe(true);
   for(let i=0;i<320;i++){await step(f,12);if((await status(f))[0].mission.status!=='running')break;}
   const final=(await status(f))[0].mission;
   expect(final,JSON.stringify(final)).toMatchObject({status:'completed',goals:[
     {status:'completed',evidence:{kind:'pickup'}},
     {status:'completed',evidence:{kind:'visit',carry:{objectId:'payload',graspVerified:false}}},
     {status:'completed',evidence:{kind:'place',targetId:'destination',objectId:'payload',surfaceId:'top',settled:true,contactVerified:true}}
   ]});
   expect(f.world.interactions.heldByAgent('porter')).toBeNull();
   expect(f.world.spatial.supportGeometry('payload','destination',{surfaceId:'top'}).supported).toBe(true);
   expect(f.world.physics.manipulationBody('payload').body).toBe('dynamic');
   expect(f.world.agents.status().reservations).toEqual([]);
   await step(f,120);
   expect(f.world.spatial.supportGeometry('payload','destination',{surfaceId:'top'}).supported).toBe(true);
   expect((await status(f))[0].mission).toEqual(final);
 }finally{close(f);}
},30000);

it('never delivers the wrong carried payload when a placement goal names a different object',async()=>{
 const f=await fixture();
 try{
   await add(f,'porter',[-2,0,1]);
   await f.world.spawn('cup',{id:'payload_a',position:[-1,.05,0]});
   await f.world.spawn('cup',{id:'payload_b',position:[-3,.05,-2]});
   await f.world.spawn('table',{id:'destination',position:[3,0,0]});
   await f.world.navigation.ensureCurrent();
   await set(f,'porter',{goal:{kind:'mission',goals:[
     {id:'collect',kind:'pickup',targetId:'payload_a'},
     {id:'wrong',kind:'place',targetId:'destination',objectId:'payload_b',maxAttempts:1,dependsOn:['collect']}
   ]},intervalTicks:6,speed:2});
   for(let i=0;i<300;i++){await step(f,12);if((await status(f))[0].mission.status!=='running')break;}
   const state=(await status(f))[0].mission;
   expect(state,JSON.stringify(state)).toMatchObject({status:'failed',goals:[{status:'completed'},{status:'failed',lastFailure:'carry-unverified',evidence:null}]});
   expect(f.world.interactions.heldByAgent('porter')).toBe('payload_a');
   expect(f.world.agents.status().reservations).toEqual([]);
 }finally{close(f);}
},30000);

it('cancels an owned real pickup approach before transfer, then leaves a manual replacement route untouched',async()=>{
 const f=await fixture();
 try{
   await add(f,'porter',[-6,0,0]);
   await f.world.spawn('cup',{id:'payload',position:[3,.05,0]});
   await f.world.navigation.ensureCurrent();
   await set(f,'porter',{goal:{kind:'mission',goals:[{id:'collect',kind:'pickup',targetId:'payload'}]},intervalTicks:6,speed:2});
   for(let i=0;i<180;i++){await step(f,1);if(f.world.locomotion.isBusy('porter'))break;}
   expect(f.world.locomotion.isBusy('porter')).toBe(true);
   expect(f.world.agents.status().reservations).toMatchObject([{actorId:'porter',targetId:'payload'}]);
   const manual=f.world.commands.navigate('porter',[-6,0,3],{speed:2});
   await f.scene.npc({operation:'remove',actorId:'porter'});
   await step(f,300);expect(await manual).toMatchObject({status:'arrived'});
   expect(f.world.interactions.heldByAgent('porter')).toBeNull();
   expect(f.world.store.get('payload').state.heldBy).toBeUndefined();
   expect(f.world.agents.status().reservations).toEqual([]);
   expect(await status(f)).toEqual([]);
 }finally{close(f);}
},30000);

it('fails an in-flight carrying visit if the payload is released and never verifies an empty-handed arrival',async()=>{
 const f=await fixture();
 try{
   await add(f,'porter',[-3,0,1]);await f.world.spawn('cup',{id:'payload',position:[-2,.05,0]});
   await f.world.navigation.ensureCurrent();
   await set(f,'porter',{goal:{kind:'mission',goals:[
     {id:'collect',kind:'pickup',targetId:'payload'},
     {id:'transport',kind:'visit',carrying:'payload',destinations:[[5,0,3]],dependsOn:['collect']}
   ]},intervalTicks:6,speed:2});
   let started=false;
   for(let i=0;i<360;i++){await step(f,3);const current=(await status(f))[0];if(current.mission.goals[0].status==='completed'&&f.world.locomotion.isBusy('porter')){started=true;break;}}
   expect(started).toBe(true);
   f.world.interactions.releaseHeld('payload','MANUAL_RELEASE');
   await step(f,12);
   const current=(await status(f))[0];
   expect(current.mission).toMatchObject({status:'failed',goals:[{status:'completed'},{status:'failed',lastFailure:'carry-unverified',evidence:null}]});
   expect(f.world.locomotion.isBusy('porter')).toBe(false);
   expect(f.world.interactions.heldByAgent('porter')).toBeNull();
 }finally{close(f);}
},30000);

it('coordinates independent real workers, reassigns a failed observation and releases a cross-agent dependency only after verified sight',async()=>{
 const f=await fixture();
 try{
   await add(f,'coordinator',[-8,0,-8]);await add(f,'far_scout',[-7,0,0]);await add(f,'near_scout',[0,0,1]);await add(f,'courier',[5,0,2]);
   await f.world.spawn('cup',{id:'beacon',position:[0,.05,-1]});await f.world.navigation.ensureCurrent();
   const task=(id,candidates,goals,dependsOn=[])=>({id,candidates,dependsOn,mission:{kind:'mission',goals}});
   await set(f,'coordinator',{goal:{kind:'team',tasks:[
     task('survey',['far_scout','near_scout'],[{id:'inspect',kind:'observe',targetId:'beacon',maxAttempts:1}]),
     task('patrol',['courier'],[{id:'reach',kind:'visit',destinations:[[4,0,5]],tolerance:.4}]),
     task('confirm',['far_scout'],[{id:'arrive',kind:'visit',destinations:[[-4,0,2]],tolerance:.4}],['survey'])
   ]},radius:3,intervalTicks:6,speed:2});
   const team=async()=>(await status(f)).find(a=>a.actorId==='coordinator').team;
   await step(f,1);
   const initial=await team();
   expect(initial.tasks).toMatchObject([
     {assignment:{actorId:'far_scout'}},{assignment:{actorId:'courier'}},{status:'waiting',assignment:null}
   ]);
   await step(f,1);
   const reassigned=await team();
   expect(reassigned.tasks[0]).toMatchObject({attempts:[{actorId:'far_scout',reason:'mission-failed'}],assignment:{actorId:'near_scout'}});
   // Workers are transient; only coordinator state is durable.
   const snapshot=f.world.snapshot();
   expect(snapshot.objects.filter(o=>o.npc).map(o=>o.id)).toEqual(['coordinator']);
   expect(snapshot.objects.find(o=>o.id==='coordinator').npc.teamProgress.tasks[0].assignment.actorId).toBe('near_scout');
   await f.world.restore(snapshot);
   expect(await team()).toEqual(reassigned);
   for(let i=0;i<200;i++){await step(f,12);if((await team()).status!=='running')break;}
   const completed=await team();
   expect(completed,JSON.stringify(completed)).toMatchObject({status:'completed',tasks:[
     {status:'completed',assignment:{actorId:'near_scout',progress:[{evidence:{kind:'observe',targetId:'beacon'}}]}},
     {status:'completed',assignment:{actorId:'courier',progress:[{evidence:{kind:'visit'}}]}},
     {status:'completed',assignment:{actorId:'far_scout',progress:[{evidence:{kind:'visit'}}]}}
   ]});
   expect(pos(f,'courier')[2]).toBeGreaterThan(4.5);
   expect(pos(f,'far_scout')[0]).toBeGreaterThan(-4.5);
   await step(f,120);expect((await status(f)).map(a=>a.actorId)).toEqual(['coordinator']);
   expect(await team()).toEqual(completed);
 }finally{close(f);}
},30000);

it('keeps a physical logistics chain on one worker while another verifies a separate destination and unlocks the delivery',async()=>{
 const f=await fixture();
 try{
   await add(f,'coordinator',[-8,0,-8]);await add(f,'porter',[-3,0,1]);await add(f,'inspector',[4,0,2]);
   await f.world.spawn('cup',{id:'payload',position:[-2,.05,0]});
   await f.world.spawn('table',{id:'destination',position:[3,0,0]});await f.world.navigation.ensureCurrent();
   const task=(id,candidates,goals,dependsOn=[])=>({id,candidates,dependsOn,mission:{kind:'mission',goals}});
   await set(f,'coordinator',{goal:{kind:'team',tasks:[
     task('survey',['inspector'],[{id:'visible',kind:'observe',targetId:'destination',maxAttempts:2}]),
     task('logistics',['porter'],[
       {id:'collect',kind:'pickup',targetId:'payload'},
       {id:'transport',kind:'visit',carrying:'payload',destinations:[[0,0,2]],dependsOn:['collect'],tolerance:.4},
       {id:'deliver',kind:'place',targetId:'destination',objectId:'payload',surfaceId:'top',dependsOn:['transport']}
     ],['survey'])
   ]},radius:8,intervalTicks:12,speed:2});
   const team=async()=>(await status(f)).find(a=>a.actorId==='coordinator').team;
   let carried=false;
   for(let i=0;i<400;i++){
     await step(f,6);const state=await team();
     if(state.tasks[1].assignment?.progress[0].evidence){
       expect(state.tasks[0].status).toBe('completed');
       expect(f.world.interactions.heldByAgent('porter')).toBe('payload');
       const saved=f.world.snapshot();await f.world.restore(saved);
       expect(await team()).toEqual(state);carried=true;break;
     }
     if(state.status==='failed')break;
   }
   expect(carried,JSON.stringify(await team())).toBe(true);
   for(let i=0;i<320;i++){await step(f,12);if((await team()).status!=='running')break;}
   const final=await team();
   expect(final,JSON.stringify(final)).toMatchObject({status:'completed',tasks:[
     {status:'completed',assignment:{actorId:'inspector'}},
     {status:'completed',assignment:{actorId:'porter',progress:[{evidence:{kind:'pickup'}},{evidence:{kind:'visit',carry:{objectId:'payload'}}},{evidence:{kind:'place',contactVerified:true}}]}}
   ]});
   expect(f.world.spatial.supportGeometry('payload','destination',{surfaceId:'top'}).supported).toBe(true);
   expect(f.world.agents.status().reservations).toEqual([]);
 }finally{close(f);}
},30000);

it('serializes contending real worker operations on the same physical asset',async()=>{
 const f=await fixture();
 try{
   await add(f,'coordinator',[-8,0,-8]);await add(f,'left_operator',[-2,0,1.5]);await add(f,'right_operator',[2,0,1.5]);
   await f.world.spawn('industrial_cabinet',{id:'station',position:[0,0,-2.5]});await f.world.navigation.ensureCurrent();
   const task=(id,actorId,partName)=>({id,candidates:[actorId],mission:{kind:'mission',goals:[{id:'open',kind:'actuate',targetId:'station',partName,action:'open',maxAttempts:3}]}});
   await set(f,'coordinator',{goal:{kind:'team',tasks:[task('left','left_operator','left_door'),task('right','right_operator','right_door')]},intervalTicks:6,speed:2});
   const team=async()=>(await status(f)).find(a=>a.actorId==='coordinator').team;
   const owners=new Set(),receipts=[];
   const execute=f.world.commands.approachAndInteract.bind(f.world.commands);
   f.world.commands.approachAndInteract=async(...args)=>{
     try{const result=await execute(...args);receipts.push({actor:args[0],result});return result;}
     catch(error){receipts.push({actor:args[0],error:error.code??error.message,details:error.details});throw error;}
   };
   for(let i=0;i<2000;i++){
     await step(f,1);
     const leases=f.world.agents.status().reservations.filter(r=>r.targetId==='station');
     expect(leases.length).toBeLessThanOrEqual(1);
     if(leases[0])owners.add(leases[0].actorId);
     if(i%6===0&&(await team()).status!=='running')break;
   }
   expect(owners).toEqual(new Set(['left_operator','right_operator']));
   const final=await team();
   expect(receipts.map(r=>({actor:r.actor,status:r.result?.status}))).toEqual([
     {actor:'left_operator',status:'action-completed'},{actor:'right_operator',status:'action-completed'}
   ]);
   expect(receipts[1].result.arrivalCorrection).toMatchObject({status:'arrived'});
   expect(receipts[1].result.reach).toMatchObject({interactable:true,visible:true});
   expect(final,JSON.stringify(final)).toMatchObject({status:'completed',tasks:[
     {status:'completed',assignment:{actorId:'left_operator',progress:[{evidence:{kind:'actuate',partName:'left_door'}}]}},
     {status:'completed',assignment:{actorId:'right_operator',progress:[{evidence:{kind:'actuate',partName:'right_door'}}]}}
   ]});
   expect(f.world.agents.status().reservations).toEqual([]);
 }finally{close(f);}
},30000);

it('captures a bounded authoring catalog, previews without mutation, and rejects stale or unconfirmed plan application',async()=>{
 const f=await fixture();
 try{
   await add(f,'planner',[0,0,0]);await add(f,'runner',[2,0,1]);
   await f.world.spawn('cup',{id:'signal',position:[0,.05,-2]});
   const revision=f.scene.getRevision(),before=f.world.snapshot();
   const catalog=await f.scene.npc({operation:'catalog',actorId:'planner'});
   expect(catalog.value).toMatchObject({actorId:'planner',entities:expect.arrayContaining([
     expect.objectContaining({id:'planner',navigate:true,holdAnchor:true,configured:false}),
     expect.objectContaining({id:'signal',carryable:true})
   ])});
   const config={goal:{kind:'team',tasks:[{id:'survey',candidates:['runner'],mission:{kind:'mission',goals:[{id:'see',kind:'observe',targetId:'signal'}]}}]}};
   const request={operation:'preview',actorId:'planner',config};
   const preview=await f.scene.npc(request,{expectedRevision:revision});
   expect(preview.value).toMatchObject({valid:true,scope:'admission-only',replacesPolicy:false});
   expect(f.scene.getRevision()).toBe(revision);
   expect(f.world.snapshot()).toEqual(before);expect(await status(f)).toEqual([]);
   await expect(f.scene.npc({...request,config:{goal:{kind:'mission',goals:[{id:'see',kind:'observe',targetId:'ghost'}]}}})).rejects.toThrow();
   await expect(f.scene.npc({operation:'apply-plan',actorId:'planner',config})).rejects.toThrow('REVISION_REQUIRED');
   await add(f,'another',[5,0,5]);
   await expect(f.scene.npc(request,{expectedRevision:revision})).rejects.toThrow('REVISION_CONFLICT');
   await expect(f.scene.npc({operation:'apply-plan',actorId:'planner',config},{expectedRevision:revision})).rejects.toThrow('REVISION_CONFLICT');
   expect(await status(f)).toEqual([]);
   const rev=f.scene.getRevision(),pre=await f.scene.npc(request,{expectedRevision:rev});
   const applied=await f.scene.npc({operation:'apply-plan',actorId:'planner',config:pre.value.config},{expectedRevision:rev});
   expect(applied.mutation).toBe('committed');
   const rev2=f.scene.getRevision(),replacement=await f.scene.npc(request,{expectedRevision:rev2});
   expect(replacement.value.replacesPolicy).toBe(true);
   await expect(f.scene.npc({operation:'apply-plan',actorId:'planner',config},{expectedRevision:rev2})).rejects.toThrow('NPC_PLAN_REPLACEMENT_CONFIRMATION_REQUIRED');
   expect(f.scene.getRevision()).toBe(rev2);
   for(let i=0;i<30;i++){await step(f,12);if((await status(f)).find(a=>a.actorId==='planner').team.status!=='running')break;}
   expect((await status(f)).find(a=>a.actorId==='planner').team).toMatchObject({status:'completed',tasks:[{assignment:{actorId:'runner',progress:[{evidence:{kind:'observe',targetId:'signal'}}]}}]});
 }finally{close(f);}
},30000);

it('repairs a failed real observation without resetting completed evidence, and restores the repair before execution',async()=>{
 const f=await fixture();
 try{
   await add(f,'explorer',[-6,0,0]);
   await f.world.spawn('cup',{id:'signal',position:[3,.05,0]});await f.world.navigation.ensureCurrent();
   await set(f,'explorer',{goal:{kind:'mission',goals:[
     {id:'start',kind:'visit',destinations:[[-6,0,0]]},
     {id:'inspect',kind:'observe',targetId:'signal',maxAttempts:1,dependsOn:['start']},
     {id:'return',kind:'visit',destinations:[[-6,0,2]],dependsOn:['inspect']}
   ]},radius:3,intervalTicks:6,speed:2});
   for(let i=0;i<12;i++){await step(f,6);if((await status(f))[0].mission.status==='failed')break;}
   const failed=(await status(f))[0];
   expect(failed.mission).toMatchObject({status:'failed',goals:[{status:'completed'},{status:'failed',lastFailure:'not-visible'},{status:'blocked'}]});
   const original=structuredClone(failed.config.goal),completed=structuredClone(failed.missionProgress[0]),rev=f.scene.getRevision();
   const context=await f.scene.npc({operation:'repair-context',actorId:'explorer'});
   expect(context.revision).toBe(rev);expect(context.value).toMatchObject({goalId:'inspect',repairCount:0});
   expect(context.value.candidates.length).toBeGreaterThan(0);
   const chosen=context.value.candidates.reduce((a,b)=>a.cost<=b.cost?a:b);
   const proposal={workerId:'explorer',goalId:'inspect',repairCount:0,candidateId:chosen.id,position:chosen.position,reason:'Approach the original signal within the sensor radius'};
   const before=f.world.snapshot();
   const preview=await f.scene.npc({operation:'preview-repair',actorId:'explorer',proposal},{expectedRevision:rev});
   expect(preview.value).toMatchObject({valid:true,scope:'repair-admission-only',history:{previous:{lastFailure:'not-visible',failedAttempts:1}}});
   expect(f.world.snapshot()).toEqual(before);expect(f.scene.getRevision()).toBe(rev);
   await expect(f.scene.npc({operation:'apply-repair',actorId:'explorer',proposal:{...proposal,position:[100,0,100]}},{expectedRevision:rev})).rejects.toThrow('NPC_REPAIR_WAYPOINT_UNAVAILABLE');
   await expect(f.scene.npc({operation:'apply-repair',actorId:'explorer',proposal})).rejects.toThrow('REVISION_REQUIRED');
   expect((await status(f))[0].mission).toEqual(failed.mission);
   const result=await f.scene.npc({operation:'apply-repair',actorId:'explorer',proposal},{expectedRevision:rev});
   expect(result.mutation).toBe('committed');
   const repaired=(await status(f))[0];
   expect(repaired.missionProgress[0]).toEqual(completed);
   expect(repaired.config.goal.goals[0]).toEqual(original.goals[0]);
   expect(repaired.config.goal.goals[2]).toEqual(original.goals[2]);
   expect(repaired.config.goal.goals[1]).toEqual({...original.goals[1],dependsOn:['start',repaired.repairHistory[0].waypointId]});
   expect(repaired.repairHistory[0].previous).toEqual(failed.missionProgress[1]);
   const saved=f.world.snapshot();await f.world.restore(saved);
   expect((await status(f))[0].repairHistory).toEqual(repaired.repairHistory);
   for(let i=0;i<240;i++){await step(f,12);if((await status(f))[0].mission.status!=='running')break;}
   const final=(await status(f))[0];
   expect(final.mission,JSON.stringify(final.mission)).toMatchObject({status:'completed',goals:[
     {id:'start',status:'completed',evidence:completed.evidence},
     {id:'inspect',status:'completed',evidence:{kind:'observe',targetId:'signal'}},
     {id:'return',status:'completed',evidence:{kind:'visit'}},
     {id:repaired.repairHistory[0].waypointId,status:'completed',evidence:{kind:'visit'}}
   ]});
   expect(final.repairHistory).toEqual(repaired.repairHistory);
 }finally{close(f);}
},30000);

it('recovers the last failed team worker, retaining the prior completed team task and its partial subtask evidence',async()=>{
 const f=await fixture();
 try{
   await add(f,'coordinator',[-8,0,-8]);await add(f,'scout',[-6,0,0]);await add(f,'watcher',[3,0,2]);
   await f.world.spawn('cup',{id:'signal',position:[3,.05,0]});await f.world.navigation.ensureCurrent();
   const task=(id,worker,goals,dependsOn=[])=>({id,candidates:[worker],dependsOn,mission:{kind:'mission',goals}});
   await set(f,'coordinator',{goal:{kind:'team',tasks:[
     task('prior','watcher',[{id:'see',kind:'observe',targetId:'signal',maxAttempts:1}]),
     task('failed','scout',[{id:'start',kind:'visit',destinations:[[-6,0,0]]},{id:'see',kind:'observe',targetId:'signal',maxAttempts:1,dependsOn:['start']}],['prior'])
   ]},radius:3,intervalTicks:6,speed:2});
   const team=async()=>(await status(f)).find(a=>a.actorId==='coordinator');
   for(let i=0;i<60;i++){await step(f,6);if((await team()).team.status==='failed')break;}
   const old=await team();
   expect(old.team).toMatchObject({status:'failed',tasks:[{status:'completed'},{status:'failed',failure:'no-candidates',lastFailedAssignment:{actorId:'scout',progress:[{evidence:{kind:'visit'}},{lastFailure:'not-visible'}]}}]});
   const saved=f.world.snapshot();await f.world.restore(saved);
   const context=await f.scene.npc({operation:'repair-context',actorId:'coordinator'});
   expect(context.value).toMatchObject({taskId:'failed',workerId:'scout',goalId:'see'});
   const chosen=context.value.candidates.reduce((a,b)=>a.cost<=b.cost?a:b);
   const proposal={taskId:'failed',workerId:'scout',goalId:'see',repairCount:0,candidateId:chosen.id,position:chosen.position,reason:'Approach the signal'};
   await f.scene.npc({operation:'apply-repair',actorId:'coordinator',proposal},{expectedRevision:context.revision});
   const repaired=await team();
   expect(repaired.teamProgress.tasks[0]).toEqual(old.teamProgress.tasks[0]);
   expect(repaired.teamProgress.tasks[1].assignment.progress[0]).toEqual(old.teamProgress.tasks[1].lastFailedAssignment.progress[0]);
   expect(repaired.repairHistory[0].priorTeamAttempt).toEqual({actorId:'scout',reason:'mission-failed'});
   for(let i=0;i<180;i++){await step(f,12);if((await team()).team.status!=='running')break;}
   expect((await team()).team,JSON.stringify((await team()).team)).toMatchObject({status:'completed',tasks:[{status:'completed'},{status:'completed',assignment:{actorId:'scout'}}]});
 }finally{close(f);}
},30000);

it('relays the same payload between distinct real agents through a verified support surface and restores in transit',async()=>{
 const f=await fixture();
 try{
   await add(f,'coordinator',[-8,0,-8]);await add(f,'donor',[-3,0,1]);await add(f,'receiver',[5,0,2]);
   await f.world.spawn('cup',{id:'payload',position:[-2,.05,0]});
   await f.world.spawn('table',{id:'relay_station',position:[3,0,0]});
   await f.world.spawn('table',{id:'delivery_station',position:[-3,0,-4]});
   await f.world.navigation.ensureCurrent();
   const goal={kind:'team',tasks:[
     {id:'send',candidates:['donor'],mission:{kind:'mission',goals:[
       {id:'collect',kind:'pickup',targetId:'payload'},
       {id:'drop_at_relay',kind:'place',targetId:'relay_station',objectId:'payload',surfaceId:'top',dependsOn:['collect']}
     ]}},
     {id:'receive',candidates:['receiver'],dependsOn:['send'],handoffFrom:'send',mission:{kind:'mission',goals:[
       {id:'collect_relay',kind:'pickup',targetId:'payload',fromSupport:{targetId:'relay_station',surfaceId:'top'}},
       {id:'deliver',kind:'place',targetId:'delivery_station',objectId:'payload',surfaceId:'top',dependsOn:['collect_relay']}
     ]}}
   ]};
   await set(f,'coordinator',{goal,intervalTicks:6,speed:2});
   const team=async()=>(await status(f)).find(a=>a.actorId==='coordinator').team;
   const replay=async action=>(await f.scene.npc({operation:'replay',action})).value;
   await replay('start');
   const custody=[];let restored=false;
   for(let i=0;i<2800;i++){
     await step(f,1);
     const a=f.world.interactions.heldByAgent('donor'),b=f.world.interactions.heldByAgent('receiver');
     expect(Boolean(a)&&Boolean(b)).toBe(false);
     const holder=a?'donor':b?'receiver':null;
     if(custody.at(-1)!==holder)custody.push(holder);
     const current=await team();
     if(b&&!restored&&current.tasks[1].assignment?.progress[0].evidence){
       expect(current.tasks[0].status).toBe('completed');
       expect(current.tasks[1].assignment.progress[0].evidence.sourceSupport).toMatchObject({targetId:'relay_station',surfaceId:'top',contactVerified:true});
       const log=await replay('read');
       expect(verifyNpcReplay(log).ok).toBe(true);
       let donorPlaced=null,receiverPicked=null;
       for(let seq=log.checkpoint.seq;seq<=log.lastSeq;seq++){
         const frame=replayNpcAt(log,seq),tasks=frame.actors[0].state.teamProgress.tasks;
         if(donorPlaced===null&&tasks[0].assignment?.progress[1].evidence?.kind==='place')donorPlaced=seq;
         if(receiverPicked===null&&tasks[1].assignment?.progress[0].evidence?.sourceSupport)receiverPicked=seq;
       }
       expect(donorPlaced).not.toBeNull();expect(receiverPicked).not.toBeNull();expect(receiverPicked).toBeGreaterThan(donorPlaced);
       const saved=f.world.snapshot();await f.world.restore(saved);
       expect(await replay('read')).toMatchObject({status:'world-boundary',lastHash:log.lastHash});
       await replay('start');
       expect(await team()).toEqual(current);
       expect(f.world.interactions.heldByAgent('receiver')).toBe('payload');restored=true;
       // A completed source proof is historical; removing its station now must not cancel delivery.
       await f.scene.remove({id:'relay_station'});
       expect((await team()).tasks[1].failure).toBeNull();
     }
     if(current.status!=='running')break;
   }
   const final=await team();
   expect(final,JSON.stringify(final)).toMatchObject({status:'completed',tasks:[
     {status:'completed',assignment:{actorId:'donor',progress:[{evidence:{kind:'pickup'}},{evidence:{kind:'place',targetId:'relay_station',contactVerified:true}}]}},
     {status:'completed',assignment:{actorId:'receiver',progress:[{evidence:{kind:'pickup',targetId:'payload',sourceSupport:{targetId:'relay_station',surfaceId:'top',contactVerified:true}}},{evidence:{kind:'place',targetId:'delivery_station',contactVerified:true}}]}}
   ]});
   const deliveryLog=await replay('stop');
   expect(verifyNpcReplay(deliveryLog).ok).toBe(true);
   expect(replayNpcAt(deliveryLog,deliveryLog.lastSeq).actors[0].state.teamProgress.tasks[1].assignment.progress[1].evidence).toEqual(final.tasks[1].assignment.progress[1].evidence);
   expect(restored).toBe(true);
   expect(custody).toEqual([null,'donor',null,'receiver',null]);
   expect(f.world.spatial.supportGeometry('payload','delivery_station',{surfaceId:'top'}).supported).toBe(true);
   expect(f.world.agents.status().reservations).toEqual([]);
 }finally{close(f);}
},30000);

it('does not pick up a source-bound payload moved off the verified relay surface during the approach',async()=>{
 const f=await fixture();
 try{
   await add(f,'receiver',[-6,0,0]);
   await f.world.spawn('table',{id:'relay_station',position:[2,0,0]});
   // Produce actual support using the ordinary placement action, not a receipt.
   await add(f,'donor',[-1,0,2]);await f.world.spawn('cup',{id:'payload',position:[-1,.05,1]});
   await f.world.navigation.ensureCurrent();
   await set(f,'donor',{goal:{kind:'mission',goals:[{id:'collect',kind:'pickup',targetId:'payload'},{id:'place',kind:'place',targetId:'relay_station',objectId:'payload',surfaceId:'top',dependsOn:['collect']}]},intervalTicks:6,speed:2});
   const actor=async id=>(await status(f)).find(a=>a.actorId===id);
   for(let i=0;i<200;i++){await step(f,12);if((await actor('donor')).mission.status!=='running')break;}
   expect((await actor('donor')).mission.status).toBe('completed');
   await set(f,'receiver',{goal:{kind:'mission',goals:[{id:'receive',kind:'pickup',targetId:'payload',fromSupport:{targetId:'relay_station',surfaceId:'top'},maxAttempts:1}]},intervalTicks:6,speed:2});
   let started=false;
   for(let i=0;i<240;i++){await step(f,1);if(f.world.locomotion.isBusy('receiver')){started=true;break;}}
   expect(started).toBe(true);
   // Move the support, not the reserved payload. The original physical
   // support cannot be trusted merely because the pickup had started.
   await f.scene.setTransform({id:'relay_station',transform:{position:[6,0,-4]}});
   for(let i=0;i<220;i++){await step(f,12);if((await actor('receiver')).mission.status!=='running')break;}
   expect((await actor('receiver')).mission).toMatchObject({status:'failed',goals:[{evidence:null,lastFailure:'action-unverified'}]});
   expect(f.world.interactions.heldByAgent('receiver')).toBeNull();
   expect(f.world.agents.status().reservations).toEqual([]);
 }finally{close(f);}
},30000);

it('detects a real mutual custody wait without dropping either payload or fabricating a successful transfer',async()=>{
 const f=await fixture();
 try{
   await add(f,'alice',[-3,0,1]);await add(f,'bob',[3,0,1]);
   await f.world.spawn('cup',{id:'payload_a',position:[-2,.05,0]});
   await f.world.spawn('cup',{id:'payload_b',position:[2,.05,0]});await f.world.navigation.ensureCurrent();
   for(const [actorId,targetId] of [['alice','payload_a'],['bob','payload_b']])
     await set(f,actorId,{goal:{kind:'mission',goals:[{id:'collect',kind:'pickup',targetId}]},intervalTicks:6,speed:2});
   for(let i=0;i<150;i++){await step(f,12);if((await status(f)).every(a=>a.mission.status==='completed'))break;}
   expect((await status(f)).every(a=>a.mission.status==='completed')).toBe(true);
   for(const [actorId,targetId] of [['alice','payload_b'],['bob','payload_a']])
     await set(f,actorId,{goal:{kind:'mission',goals:[{id:'exchange',kind:'pickup',targetId}]},intervalTicks:6,speed:2});
   await step(f,1);
   const failed=await status(f);
   for(const a of failed)expect(a.mission).toMatchObject({status:'failed',goals:[{lastFailure:'resource-deadlock',failedAttempts:0,evidence:null,resourceWait:{reason:'payload-held',ticks:1,cycle:['alice','bob']}}]});
   expect(f.world.interactions.heldByAgent('alice')).toBe('payload_a');
   expect(f.world.interactions.heldByAgent('bob')).toBe('payload_b');
   expect(f.world.agents.status().reservations).toEqual([]);
   const saved=f.world.snapshot();await f.world.restore(saved);
   expect(await status(f)).toEqual(failed);
 }finally{close(f);}
},30000);

it('automatically recovers a real failed mission only after explicit opt-in, retaining original progress',async()=>{
 const f=await fixture();
 try{
   await add(f,'explorer',[-6,0,0]);
   await f.world.spawn('cup',{id:'signal',position:[3,.05,0]});await f.world.navigation.ensureCurrent();
   await set(f,'explorer',{goal:{kind:'mission',goals:[
     {id:'origin',kind:'visit',destinations:[[-6,0,0]]},
     {id:'inspect',kind:'observe',targetId:'signal',maxAttempts:1,dependsOn:['origin']},
     {id:'return',kind:'visit',destinations:[[-6,0,2]],dependsOn:['inspect']}
   ]},radius:3,intervalTicks:6,speed:2});
   const actor=async()=>(await status(f))[0];
   for(let i=0;i<20;i++){await step(f,6);if((await actor()).mission.status==='failed')break;}
   const failed=await actor();
   expect(failed.mission.status).toBe('failed');
   await step(f,120);expect((await actor()).repairHistory).toBeUndefined();
   expect((await actor()).missionProgress).toEqual(failed.missionProgress);
   const toggle={operation:'set-auto-repair',actorId:'explorer',enabled:true};
   await expect(f.scene.npc(toggle)).rejects.toThrow('REVISION_REQUIRED');
   const revision=f.scene.getRevision();
   await f.scene.npc(toggle,{expectedRevision:revision});
   expect((await actor()).missionProgress).toEqual(failed.missionProgress);
   const saved=f.world.snapshot();await f.world.restore(saved);
   for(let i=0;i<200;i++){await step(f,12);if((await actor()).mission.status==='completed')break;}
   const final=await actor();
   expect(final.mission,JSON.stringify(final)).toMatchObject({status:'completed',goals:[
     {id:'origin',evidence:failed.missionProgress[0].evidence},
     {id:'inspect',evidence:{kind:'observe',targetId:'signal'}},
     {id:'return',evidence:{kind:'visit'}},
     {id:'recovery_1',evidence:{kind:'visit'}}
   ]});
   expect(final.repairHistory).toMatchObject([{strategy:'local',previous:failed.missionProgress[1]}]);
   expect(final.autoRecovery).toBeUndefined();
   await f.scene.npc({...toggle,enabled:false},{expectedRevision:f.scene.getRevision()});
   expect((await actor()).config.autoRepair).toBeUndefined();
   expect((await actor()).missionProgress).toEqual(final.missionProgress);
 }finally{close(f);}
},30000);

it('autonomously recovers a terminal team while preserving the completed independent task',async()=>{
 const f=await fixture();
 try{
   await add(f,'coordinator',[-8,0,-8]);await add(f,'scout',[-6,0,0]);await add(f,'watcher',[3,0,2]);
   await f.world.spawn('cup',{id:'signal',position:[3,.05,0]});await f.world.navigation.ensureCurrent();
   await set(f,'coordinator',{goal:{kind:'team',tasks:[
     {id:'prior',candidates:['watcher'],mission:{kind:'mission',goals:[{id:'see',kind:'observe',targetId:'signal',maxAttempts:1}]}},
     {id:'scout',candidates:['scout'],dependsOn:['prior'],mission:{kind:'mission',goals:[
       {id:'start',kind:'visit',destinations:[[-6,0,0]]},{id:'see',kind:'observe',targetId:'signal',maxAttempts:1,dependsOn:['start']}
     ]}}
   ]},radius:3,intervalTicks:6,speed:2,autoRepair:'local'});
   const team=async()=>(await status(f)).find(a=>a.actorId==='coordinator');
   let evidence;
   for(let i=0;i<220;i++){
     await step(f,6);const row=await team();
     if(row.team.tasks[0].status==='completed'&&!evidence)evidence=structuredClone(row.teamProgress.tasks[0]);
     if(row.team.status==='completed')break;
   }
   const final=await team();
   expect(final.team,JSON.stringify(final)).toMatchObject({status:'completed',tasks:[{status:'completed'},{status:'completed',assignment:{actorId:'scout'}}]});
   expect(final.teamProgress.tasks[0]).toEqual(evidence);
   expect(final.repairHistory).toMatchObject([{strategy:'local',workerId:'scout',taskId:'scout',previous:{lastFailure:'not-visible'}}]);
 }finally{close(f);}
},30000);

it('records real failed observation and autonomous recovery evidence, reconstructs history without mutating the world',async()=>{
 const f=await fixture();
 try{
   await add(f,'explorer',[-6,0,0]);await f.world.spawn('cup',{id:'signal',position:[3,.05,0]});
   await f.world.navigation.ensureCurrent();
   await set(f,'explorer',{goal:{kind:'mission',goals:[
     {id:'origin',kind:'visit',destinations:[[-6,0,0]]},
     {id:'inspect',kind:'observe',targetId:'signal',maxAttempts:1,dependsOn:['origin']},
     {id:'return',kind:'visit',destinations:[[-6,0,2]],dependsOn:['inspect']}
   ]},radius:3,intervalTicks:6,speed:2});
   const replay=async action=>(await f.scene.npc({operation:'replay',action})).value;
   expect(await replay('read')).toBeNull();
   const initial=await replay('start'),revision=f.scene.getRevision();
   expect(initial).toMatchObject({status:'recording',checkpoint:{seq:0},events:[]});
   const actor=async()=>(await status(f))[0];
   for(let i=0;i<20;i++){await step(f,6);if((await actor()).mission.status==='failed')break;}
   const failed=await actor(),failureArchive=await replay('read');
   expect(failed.mission.status).toBe('failed');
   const failedFrame=replayNpcAt(failureArchive,failureArchive.lastSeq);
   expect(failedFrame.actors[0].state.missionProgress).toEqual(failed.missionProgress);
   expect(f.scene.getRevision()).toBe(revision);
   await f.scene.npc({operation:'set-auto-repair',actorId:'explorer',enabled:true},{expectedRevision:revision});
   for(let i=0;i<200;i++){await step(f,12);if((await actor()).mission.status==='completed')break;}
   const final=await actor();expect(final.mission.status).toBe('completed');
   const before=f.world.snapshot(),archive=await replay('stop');
   expect(archive.status).toBe('stopped');expect(verifyNpcReplay(archive).ok).toBe(true);
   const reconstructed=replayNpcAt(archive,archive.lastSeq).actors[0].state;
   expect(reconstructed.missionProgress).toEqual(final.missionProgress);
   expect(reconstructed.repairHistory).toEqual(final.repairHistory);
   expect(reconstructed.missionProgress[0]).toEqual(failed.missionProgress[0]);
   expect(reconstructed.missionProgress[1].evidence).toMatchObject({kind:'observe',targetId:'signal'});
   expect(diffNpcReplay(archive,failureArchive.lastSeq,archive.lastSeq)).toMatchObject([{actorId:'explorer',kind:'changed'}]);
   expect(f.world.snapshot()).toEqual(before);
   await step(f,60);expect(await replay('read')).toEqual(archive);
   await replay('start');await f.world.restore(f.world.snapshot());
   expect(await replay('read')).toMatchObject({status:'world-boundary'});
 }finally{close(f);}
},30000);