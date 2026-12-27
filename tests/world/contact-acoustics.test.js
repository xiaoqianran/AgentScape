import { expect, it, vi } from 'vitest';
import { Object3D } from 'three';
import { createRapierPhysicsSystem } from '../helpers/createRapierPhysicsSystem.js';
import { createJoltPhysicsSystem } from '../helpers/createJoltPhysicsSystem.js';
import { SimulationSession } from '../../modules/world/runtime/simulation/SimulationSession.js';
import { ThermalSystem } from '../../modules/world/runtime/simulation/ThermalSystem.js';
import { WorldTimeline } from '../../modules/world/runtime/simulation/WorldTimeline.js';
import { attachContactAcoustics } from '../../modules/world/runtime/systems/ContactAcoustics.js';
import { attachSurfaceConditions, bindHeater } from '../../modules/world/runtime/systems/SurfaceConditions.js';

function scene(physics, fixedDt = 1/60) {
  const store = new Map();
  const world = { physics, store, entities: store, events: { emit: vi.fn() } };
  world.simulation = new SimulationSession({
    fixedDt, executeStep(dt) { physics.step?.(dt, store); },
    afterStep({tick}) { world.timeline.advance(tick); }
  });
  world.timeline = new WorldTimeline(world);
  return world;
}

it.each([['rapier', createRapierPhysicsSystem], ['jolt', createJoltPhysicsSystem]])(
  '%s real contact reaches nearby ears through timeline and raycast', async (_, create) => {
    const physics = create();
    await physics.init();
    const world = scene(physics);
    const heard = x => world.timeline.observeActorSounds('ear', {eye:[x,1,0],forward:[0,0,-1]});
    const events = [];
    const bridge = attachContactAcoustics(world, {
      sources:[{id:'cup'}], materialOf: p => p.objectId === 'cup' ? 'glass' : 'metal',
      onSound: e => events.push(e)
    });
    try {
      for (const [id,x,y] of [['cup',0,2],['desk',0,0],['partition',1.5,1]]) {
        const object = new Object3D();
        object.position.set(x,y,0);
        physics.addObject(id, {id,source:{kind:'builtin'},physics:{
          body:id === 'cup' ? 'dynamic' : 'fixed',
          colliders:[{shape:'box',halfExtents:[.5,.5,.5]}]
        }},object);
        world.store.set(id,{id,object});
      }
      for(let i=0;i<100 && !events.length;i++) world.simulation.step();
      expect(events[0].materials).toEqual(['glass','metal']);
      expect(heard(-3)).toEqual([]);
      world.simulation.step();
      const clear = heard(-3)[0], blocked = heard(3)[0];
      expect(clear.category).toBe('contact.impact');
      expect(clear.occluded).toBe(false);
      expect(blocked.occluded).toBe(true);
      expect(blocked.audibility).toBeLessThan(clear.audibility);
      expect(heard(20)).toEqual([]);
      for(let i=0;i<12;i++) world.simulation.step();
      expect(heard(-3)).toEqual([]);
    } finally { bridge.dispose(); physics.dispose(); }
  }
);

it('classifies ongoing contact, cancels pending cue and isolates broken audio', () => {
  let spin = 0;
  const world = scene({
    articulationContacts: () => [{external:true,activeContactCount:1,normal:[0,1,0],
      source:{objectId:'ball'},target:{kind:'environment',environmentId:'floor'}}],
    getMotion: () => ({linearVelocity:[1,0,0],angularVelocity:[0,0,spin]})
  },0.15);
  const events = [], onError = vi.fn();
  const bridge = attachContactAcoustics(world, {
    sources:[{id:'ball'}],rollingRadiusOf:()=>0.5,wetnessOf:()=>1,
    onSound:e=>events.push(e),onError,slotFor:()=>({play(){throw Error('offline');}})
  });
  world.simulation.step();
  world.simulation.step();
  spin = 2;
  world.simulation.step();
  expect(events.map(e=>e.category)).toEqual(['contact.impact','contact.slide','contact.roll']);
  expect(events[0].radius).toBeCloseTo(1.8);
  expect(onError).toHaveBeenCalledTimes(3);
  bridge.dispose();
  expect(world.timeline.cues).toEqual([]);
});

it('rain wets exposed surfaces, heating speeds drying and restores original power', () => {
  const world = scene({},1);
  const thermal = world.thermal = new ThermalSystem();
  thermal.register('hot',{
    schema:'agentscape.simulation-profile',schemaVersion:1,model:'lumped-thermal-v1',
    material:{name:'metal',densityKgM3:1000,specificHeatJkgK:1000,conductivityWmK:1,provenance:'authored'},
    thermal:{mass:{mode:'explicit',massKg:1},initialTemperatureK:293.15,heatPowerW:5,
      ambientTemperatureK:293.15,ambientConductanceWPerK:0,contactConductanceWPerK:0}
  });
  const heater = bindHeater(thermal,'hot',{watts:1000});
  const surfaces = attachSurfaceConditions(world,[{id:'hot'},{id:'cold'},{id:'inside',exposed:false}]);
  const wet = objectId => surfaces.wetnessOf({objectId});
  world.timeline.schedule(1,{kind:'environment',weather:'rain',daylight:1,humidity:1});
  world.simulation.step();
  expect(wet('hot')).toBeGreaterThan(0);
  expect(wet('inside')).toBe(0);
  heater.setPowered(true);
  for(let i=0;i<600;i++) thermal.step(1/60);
  heater.dispose();
  expect(thermal.readState('hot').heatPowerW).toBe(5);
  world.timeline.schedule(2,{kind:'environment',weather:'clear',daylight:1,humidity:0,wind:[5,0,0]});
  world.simulation.step();
  expect(wet('hot')).toBeLessThan(wet('cold'));
  surfaces.dispose();
  const saved = surfaces.snapshot();
  world.simulation.step();
  expect(surfaces.snapshot()).toEqual(saved);
});
