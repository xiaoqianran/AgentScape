import {expect,it} from 'vitest';
import {Group} from 'three';
import {EventBus} from '../../foundation/EventBus.js';
import {SimulationSession} from '../../modules/world/runtime/simulation/SimulationSession.js';
import {WorldTimeline} from '../../modules/world/runtime/simulation/WorldTimeline.js';

it('uses completed simulation steps to drive weather and actor-relative hearing without an audio device',()=>{
  const drum=new Group(), actor=new Group();
  drum.position.x=3;
  const world={events:new EventBus(),store:new Map(),entities:new Map([['drum',{object:drum}],['actor',{object:actor}]])};
  const timeline=new WorldTimeline(world);
  let busy=true;
  world.simulation=new SimulationSession({executeStep:()=>!busy,afterStep:({tick})=>timeline.advance(tick)});
  const cue={kind:'sound',source:'drum',category:'drum.hit',radius:6,ticks:2};
  timeline.schedule(1,cue);
  timeline.schedule(1,{kind:'environment',weather:'rain',daylight:.4});
  timeline.schedule(1,cue)();
  world.simulation.step();
  expect(timeline.observeSounds('actor')).toEqual([]);
  busy=false;
  world.simulation.step();
  expect(timeline.environment).toEqual({weather:'rain',daylight:.4});
  expect(timeline.observeSounds('actor')).toEqual([{occluded:false,source:'drum',category:'drum.hit',direction:[1,0,0],distance:3,audibility:.5}]);
  world.physics={raycast:()=>({distance:1})};
  expect(timeline.observeSounds('actor')[0]).toMatchObject({occluded:true,audibility:.175});
  const checkpoint=timeline.snapshot();
  timeline.reset();
  timeline.restore(checkpoint);
  expect(timeline.observeSounds('actor')[0].source).toBe('drum');
  actor.rotation.y=Math.PI;
  expect(timeline.observeSounds('actor')[0].direction[0]).toBeCloseTo(-1);
  actor.position.x=12;
  expect(timeline.observeSounds('actor')).toEqual([]);
  actor.position.x=0;
  world.simulation.step();
  world.simulation.step();
  expect(timeline.observeSounds('actor')).toEqual([]);
});

it('persists complete bounded weather state without leaking mutable references',()=>{
  const world={events:new EventBus(),store:new Map(),entities:new Map()};
  const timeline=new WorldTimeline(world);
  world.simulation=new SimulationSession({executeStep:()=>true,afterStep:({tick})=>timeline.advance(tick)});
  const states=[];
  world.events.on('timeline.environment-state',({state,tick})=>{states.push({state:structuredClone(state),tick});if(state.wind)state.wind[0]=99;});
  const cue={kind:'environment',weather:'dust',daylight:.4,wind:[2,0,-3],precipitation:.8,humidity:.2,temperatureC:-15,sunAzimuth:25,sunElevation:12};
  timeline.schedule(1,cue);
  cue.wind[0]=40;
  const pending=timeline.snapshot();pending.cues[0].cue.wind[0]=50;
  world.simulation.step();
  expect(timeline.environmentState().wind).toEqual([2,0,-3]);
  expect(states.at(-1).tick).toBe(1);
  const saved=timeline.snapshot();saved.environment.wind[0]=60;
  expect(timeline.environmentState().wind).toEqual([2,0,-3]);
  const checkpoint=timeline.snapshot();
  timeline.reset();
  timeline.restore(checkpoint);
  expect(timeline.environmentState()).toEqual(checkpoint.environment);
  expect(states.at(-1).state).toEqual(checkpoint.environment);
  expect(()=>timeline.schedule(2,{kind:'environment',weather:'rain',daylight:1,wind:[101,0,0]})).toThrow();
  expect(()=>timeline.schedule(2,{kind:'environment',weather:'rain',daylight:1,humidity:1.1})).toThrow();
  timeline.schedule(2,{kind:'environment',weather:'clear',daylight:1});world.simulation.step();
  expect(timeline.environmentState()).toEqual({weather:'clear',daylight:1});
});

it('actor hearing uses a physical ear, excludes inaudible cues and timestamps only received events',()=>{
  const actor=new Group(),bell=new Group(),quiet=new Group(),remote=new Group();
  bell.position.set(3,1.6,0);quiet.position.set(5.8,1.6,0);remote.position.set(20,1.6,0);
  const entities=new Map([['actor',{object:actor}],['bell',{object:bell}],['quiet',{object:quiet}],['remote',{object:remote}]]);
  const world={events:new EventBus(),store:new Map(),entities};
  const timeline=new WorldTimeline(world);
  world.simulation=new SimulationSession({executeStep:()=>true,afterStep:({tick})=>timeline.advance(tick)});
  for(const [source,radius] of [['bell',6],['quiet',6],['remote',100]])timeline.schedule(1,{kind:'sound',source,category:source+'.cue',radius,ticks:3});
  world.simulation.step();
  const pose={eye:[0,1.6,0],forward:{x:0,z:-1}};
  expect(timeline.observeActorSounds('actor',pose)).toEqual([]);
  const rays=[];
  world.physics={raycast:(origin,target,options)=>{rays.push({origin,target,options});return {distance:1};}};
  const result=timeline.observeActorSounds('actor',pose);
  expect(result).toEqual([{source:'bell',category:'bell.cue',occluded:true,distance:3,direction:[1,0,0],audibility:.175,emittedTick:1,heardAtTick:1}]);
  expect(rays.every(r=>r.origin[1]===1.6&&r.options.excludeIds.includes('actor'))).toBe(true);
  world.simulation.step();
  expect(timeline.observeActorSounds('actor',pose)[0].heardAtTick).toBe(2);
  world.simulation.step();world.simulation.step();
  expect(timeline.observeActorSounds('actor',pose)).toEqual([]);
});


it('does not serialize or retarget live observed sound to a same-ID replacement',()=>{
  const world={events:new EventBus(),store:new Map(),entities:new Map()};
  const timeline=new WorldTimeline(world);
  world.simulation=new SimulationSession({executeStep:()=>true,afterStep:({tick})=>timeline.advance(tick)});
  const makeRecord=x=>({transform:{position:[x,0,0],quaternion:[0,0,0,1]}});
  const first=makeRecord(2),second=makeRecord(3),ear=makeRecord(0);
  world.store.set('ear',ear);world.store.set('plate',first);
  const cue={kind:'sound',source:'plate',category:'contact.impact',radius:8,ticks:3};
  timeline.schedule(1,cue,{observedSource:first});
  expect(timeline.snapshot().cues).toEqual([]);
  world.store.set('plate',second);world.simulation.step();
  expect(timeline.observeSounds('ear')).toEqual([]);
  expect(()=>timeline.schedule(2,cue,{observedSource:first})).toThrow('STALE_SOUND_SOURCE');
  timeline.schedule(2,cue,{observedSource:second});world.simulation.step();
  expect(timeline.observeSounds('ear')[0]).toMatchObject({source:'plate',distance:3});
  expect(timeline.snapshot().sounds).toEqual([]);
  // Authored cues keep their existing portable timeline behavior.
  timeline.schedule(3,cue);expect(timeline.snapshot().cues).toHaveLength(1);
  world.simulation.step();expect(timeline.snapshot().sounds).toHaveLength(1);
});

it('cancels only the exact observed sound even within a due batch or after delivery',()=>{
  const world={events:new EventBus(),store:new Map(),entities:new Map()};
  const timeline=new WorldTimeline(world);
  world.simulation=new SimulationSession({executeStep:()=>true,afterStep:({tick})=>timeline.advance(tick)});
  const actor={transform:{position:[0,0,0],quaternion:[0,0,0,1]}};
  const first={transform:{position:[1,0,0],quaternion:[0,0,0,1]}};
  const second={transform:{position:[2,0,0],quaternion:[0,0,0,1]}};
  world.store.set('actor',actor);world.store.set('first',first);world.store.set('second',second);
  const cue=(source,category='contact.impact')=>({kind:'sound',source,category,radius:8,ticks:3});
  const cancelFirst=timeline.schedule(1,cue('first'),{observedSource:first});
  const cancelSecond=timeline.schedule(1,cue('second'),{observedSource:second});
  timeline.schedule(1,cue('second','authored.notice'));
  // Due entries have already been detached from the queue by the first event.
  const stop=world.events.on('timeline.sound',({source})=>{if(source==='first')cancelSecond();});
  world.simulation.step();stop();
  expect(timeline.observeSounds('actor').map(s=>[s.source,s.category])).toEqual([['first','contact.impact'],['second','authored.notice']]);
  cancelFirst();
  expect(timeline.observeSounds('actor').map(s=>[s.source,s.category])).toEqual([['second','authored.notice']]);
});