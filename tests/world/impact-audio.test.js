import { expect, it, vi } from 'vitest';
import { Object3D } from 'three';
import { createRapierPhysicsSystem } from '../helpers/createRapierPhysicsSystem.js';
import { createJoltPhysicsSystem } from '../helpers/createJoltPhysicsSystem.js';
import { SimulationSession } from '../../modules/world/runtime/simulation/SimulationSession.js';
import { attachImpactAudio } from '../../modules/world/runtime/systems/ImpactAudio.js';

it.each([['rapier',createRapierPhysicsSystem],['jolt',createJoltPhysicsSystem]])(
  '%s drop produces one onset with both bodies tracked', async (name, create) => {
    const physics = create();
    await physics.init();
    const store = new Map();
    const events = [], play = vi.fn();
    const simulation = new SimulationSession({ executeStep(dt) { physics.step(dt, store); } });
    const bridge = attachImpactAudio({
      simulation, physics, sources: [{id:'cup'}, {id:'desk'}],
      materialOf: p => p.objectId === 'cup' ? 'glass' : 'wood',
      onImpact: e => events.push(e), slotFor: () => ({play})
    });
    try {
      for (const id of ['desk','cup']) {
        const object = new Object3D();
        object.position.y = id === 'cup' ? 2 : 0;
        physics.addObject(id, {id,source:{kind:'builtin'},physics:{
          body:id === 'cup' ? 'dynamic' : 'fixed', collisionEvents:true,
          colliders:[{shape:'box',halfExtents:[.5,.5,.5]}]
        }},object);
        store.set(id,{id,object});
      }
      for(let i=0;i<120;i++) simulation.step();
      expect(events).toHaveLength(1);
      expect(events[0].materials).toEqual(['glass','wood']);
      expect(events[0].tick).toBeGreaterThan(1);
      if(name==='jolt') expect(events[0].impulse).toBeNull();
      else expect(events[0].impulse).toBeGreaterThan(0);
      expect(play).toHaveBeenCalledTimes(1);
      expect(physics.getCollisionEvents().some(e=>e.type==='collision-started')).toBe(true);
      bridge.dispose();
      physics.setPosition('cup',[0,2,0]);
      for(let i=0;i<120;i++) simulation.step();
      expect(events).toHaveLength(1);
    } finally { bridge.dispose(); physics.dispose(); }
  }
);
it('headless contacts rearm after separation and isolate playback errors', () => {
  let touching = true;
  const simulation = new SimulationSession({executeStep() {}});
  const physics = { articulationContacts: () => touching ? [{
    source:{kind:'object',objectId:'a'}, target:{kind:'environment',environmentId:'floor'},
    external:true, activeContactCount:1, evidenceKind:'geometric-contact'
  }] : [] };
  const onImpact = vi.fn(), onError = vi.fn();
  const config = {simulation,physics,sources:[{id:'a'}],materialOf:()=>null,onImpact,onError};
  const headless = attachImpactAudio(config);
  simulation.step();
  simulation.step();
  touching = false;
  simulation.step();
  touching = true;
  simulation.step();
  expect(onImpact.mock.calls.map(([event])=>event.tick)).toEqual([1,4]);
  headless.dispose();
  const broken = attachImpactAudio({...config,slotFor:()=>({play(){throw Error('released');}})});
  simulation.step();
  simulation.step();
  expect(onError).toHaveBeenCalledTimes(1);
  expect(onImpact).toHaveBeenCalledTimes(3);
  broken.dispose();
});
