import { describe, expect, it, vi } from 'vitest';
import { InteractionSystem } from '../../modules/world/runtime/systems/InteractionSystem.js';

const setup = (position = [0,0,0]) => {
  const physics = { getPosition:vi.fn(() => position) };
  const locomotion = { navigate:vi.fn(async() => ({ status:'arrived' })) };
  const system = new InteractionSystem({ store:{}, physics, spatial:{}, locomotion, events:{ emit(){} } });
  return { system, locomotion };
};

describe('Interaction approach execution', () => {
  it('uses the physical eye height even when an animated visual has oversized bounds', () => {
    const record={manifest:{type:'agent',physics:{colliders:[{shape:'capsule',radius:.32,halfHeight:.53,translation:[0,.85,0]}]}}};
    const physics={getPosition:()=>[0,0,0],raycast:vi.fn(()=>({id:'cup',distance:1}))};
    const spatial={getBounds:id=>id==='agent'?{size:[1,21.6,1]}:{min:[0,0,-1],max:[.2,1,-.8],center:[.1,.8,-.9]}};
    const system=new InteractionSystem({store:{get:()=>record},physics,spatial,events:{emit(){}}});
    expect(system.actorMetrics('agent').eyeHeight).toBeCloseTo(1.636);
    expect(system.interactionStatus('agent','cup').interactable).toBe(true);
    expect(physics.raycast.mock.calls[0][0][1]).toBeCloseTo(1.636);
  });
  it('preserves the established approach eye height for normal visual bounds', () => {
    const record={manifest:{type:'agent',physics:{colliders:[{shape:'capsule',radius:.32,halfHeight:.53,translation:[0,.85,0]}]}}};
    const system=new InteractionSystem({store:{get:()=>record},physics:{},spatial:{getBounds:()=>({size:[1,1.7,1]})},events:{emit(){}}});
    expect(system.actorMetrics('agent').eyeHeight).toBeCloseTo(1.7*.82);
  });
  it('does not invoke locomotion for the current pose', async() => {
    const { system, locomotion } = setup();
    await expect(system.navigateToPose('agent', { status:'current-pose', position:[0,0,0] })).resolves.toBeNull();
    await expect(system.correctToPose('agent', { status:'current-pose', position:[0,0,0] })).resolves.toBeNull();
    expect(locomotion.navigate).not.toHaveBeenCalled();
  });

  it('executes an approach pose through Locomotion', async() => {
    const { system, locomotion } = setup();
    await system.navigateToPose('agent', { status:'approach-pose', position:[2,0,1] }, { speed:3 });
    expect(locomotion.navigate).toHaveBeenCalledWith('agent', [2,0,1], { speed:3 });
  });

  it('only requests precision correction outside the correction tolerance', async() => {
    const near = setup([0.02,0,0]);
    await expect(near.system.correctToPose('agent', { status:'approach-pose', position:[0,0,0] }, { speed:2 })).resolves.toBeNull();
    expect(near.locomotion.navigate).not.toHaveBeenCalled();

    const far = setup([0.08,0,0]);
    await far.system.correctToPose('agent', { status:'approach-pose', position:[0,0,0] }, { speed:2 });
    expect(far.locomotion.navigate).toHaveBeenCalledWith('agent', [0,0,0], { speed:2, waypointTolerance:0.05 });
  });
});
