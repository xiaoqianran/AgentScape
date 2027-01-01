import { describe, expect, it, vi } from 'vitest';
import { LocomotionSystem } from '../../modules/world/runtime/systems/LocomotionSystem.js';
import { MovementGoal } from '../../modules/world/runtime/systems/MovementGoal.js';

const createHarness = ({ route } = {}) => {
  const record = {
    manifest:{ type:'agent', actions:['navigate'], physics:{ body:'kinematic' } },
    state:{}
  };
  const records = new Map([['agent', record]]);
  const store = {
    has:(id)=>records.has(id),
    get:(id)=>records.get(id),
    list:()=>[...records.entries()]
  };
  const physics = {
    getPosition:vi.fn(()=>[0,0,0]),
    getRotation:vi.fn(()=>[0,0,0,1]),
    faceCharacter:vi.fn(()=>true),
    cancelCharacterMovement:vi.fn(()=>true),
    moveCharacter:vi.fn(()=>({ success:true, grounded:true, movement:[0.1,0,0], collisions:[{ id:'wall' }] }))
  };
  const navigation = {
    findPath:vi.fn(async(start,target)=>route || ({ reachable:true, path:[start,target], cost:1 }))
  };
  return { system:new LocomotionSystem({ store, physics, navigation }), store, physics, navigation, record };
};

const settle = async() => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('one reserved movement across destination changes', () => {
  function controlled() {
    const h = createHarness(), owner = {};
    const release = h.system.reserveMovement('agent', owner);
    const goal = new MovementGoal([5,0,0], release.isCurrent);
    const run = options => h.system.follow('agent', goal, {owner, ...options});
    return {...h, owner, release, goal, run};
  }

  it.each(['success', 'error'])('ignores a late initial path %s even after the new path starts', async mode => {
    const {system, goal, navigation, run, physics} = controlled();
    const old = Promise.withResolvers();
    navigation.findPath.mockReturnValueOnce(old.promise);
    const done = run();
    goal.redirect(0, [-2,0,0]);
    system.update(.01);
    await settle();
    expect(system.status('agent')).toMatchObject({status:'moving', target:[-2,0,0], revision:1});
    if (mode === 'error') old.reject(new Error('obsolete'));
    else old.resolve({reachable:true, path:[[0,0,0],[5,0,0]], cost:5});
    await settle();
    system.update(.01);
    expect(physics.moveCharacter.mock.calls[0][1][0]).toBeLessThan(0);
    system.cancel('agent');
    await expect(done).resolves.toMatchObject({status:'cancelled', target:[-2,0,0], revision:1});
  });

  it('invalidates an old replan, measures the new start, and never resets the total budget', async () => {
    const {system, goal, run, physics, navigation} = controlled();
    const done = run({timeout:.25});
    await settle();
    system.update(.1);
    const task = system.tasks.get('agent');
    const old = Promise.withResolvers();
    navigation.findPath.mockReturnValueOnce(old.promise);
    const replan = system.replan(task, [0,0,0]);
    physics.getPosition.mockReturnValue([.1,0,0]);
    goal.redirect(0, [0,0,4]);
    system.update(.1);
    await settle();
    expect(navigation.findPath).toHaveBeenLastCalledWith([.1,0,0],[0,0,4]);
    old.resolve({reachable:false, reason:'obsolete'});
    expect(await replan).toBe(false);
    expect(system.status('agent')).toMatchObject({status:'moving', revision:1, time:.2, replanCount:1});
    system.update(.1);
    await expect(done).resolves.toMatchObject({status:'blocked', reason:'LOCOMOTION_TIMEOUT', revision:1});
    expect(goal.active).toBe(false);
  });

  it('bounds outstanding searches and superseded targets even if the navigation backend stalls', async () => {
    const {system, goal, run, navigation} = controlled();
    const pending = Promise.withResolvers();
    navigation.findPath.mockReturnValue(pending.promise);
    const done = run({timeout:.49});
    for (let i = 0; i < 50; i++) {
      goal.redirect(i, [i+10,0,0]);
      system.update(.01);
    }
    expect(navigation.findPath).toHaveBeenCalledTimes(2);
    const result = await done;
    expect(result).toMatchObject({status:'blocked', reason:'LOCOMOTION_TIMEOUT'});
    expect(result.superseded).toHaveLength(8);
    expect(result.superseded.at(-1).revision).toBe(result.revision - 1);
    expect(system.isBusy('agent')).toBe(false);
    pending.reject(new Error('late'));
    await settle();
    expect(goal.active).toBe(false);
  });

  it('shares an in-flight route for small corrections but never accumulates unbounded drift', async () => {
    const {system, goal, run, navigation} = controlled();
    const pending = Promise.withResolvers();
    navigation.findPath.mockReturnValueOnce(pending.promise);
    const done = run();
    for (let i = 1; i <= 20; i++) {
      goal.redirect(i - 1, [5 + i * .002,0,0]);
      system.update(.01);
    }
    expect(navigation.findPath).toHaveBeenCalledTimes(1);
    pending.resolve({reachable:true, path:[[0,0,0],[5,0,0]], end:{snapped:[5,0,0]}});
    await settle();
    expect(system.status('agent')).toMatchObject({status:'moving', target:[5.04,0,0], revision:20});
    expect(system.tasks.get('agent').pathStop).toBeCloseTo(.14);
    goal.redirect(20, [5.08,0,0]);
    system.update(.01);
    expect(navigation.findPath).toHaveBeenCalledTimes(1);
    goal.redirect(21, [5.12,0,0]);
    system.update(.01);
    await settle();
    expect(navigation.findPath).toHaveBeenCalledTimes(2);
    expect(system.status('agent')).toMatchObject({status:'moving', target:[5.12,0,0], revision:22});
    system.cancel('agent');
    await done;
  });

  it('retries the corrected target if the delayed backend projected too far away', async () => {
    const {system, goal, run, navigation, physics} = controlled();
    const pending = Promise.withResolvers();
    navigation.findPath.mockReturnValueOnce(pending.promise);
    const done = run();
    goal.redirect(0, [5.05,0,0]);
    system.update(.01);
    pending.resolve({reachable:true, path:[[0,0,0],[4.8,0,0]], end:{snapped:[4.8,0,0]}});
    await settle();
    expect(system.status('agent').status).toBe('planning');
    system.update(.01);
    await settle();
    expect(navigation.findPath).toHaveBeenLastCalledWith([0,0,0], [5.05,0,0]);
    expect(physics.moveCharacter).not.toHaveBeenCalled();
    expect(system.status('agent')).toMatchObject({status:'moving', target:[5.05,0,0]});
    system.cancel('agent');
    await done;
  });

  it('extends a clear straight segment for one step only while a new route is pending', async () => {
    const {system, run, goal, navigation, physics} = controlled();
    const done = run();
    await settle();
    system.update(.1);
    const slow = Promise.withResolvers();
    navigation.findPath.mockReturnValueOnce(slow.promise);
    goal.redirect(0, [5.4,0,0]);
    system.update(.1);
    expect(physics.moveCharacter).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 3; i++) system.update(.1);
    expect(physics.moveCharacter).toHaveBeenCalledTimes(2);
    slow.resolve({reachable:true, path:[[0,0,0],[5.4,0,0]], cost:5.4});
    await settle();
    expect(system.status('agent')).toMatchObject({status:'moving', v:0, revision:1});
    system.cancel('agent');
    await done;
  });

  it('retains speed only if a forward extension stays straight after pathfinding', async () => {
    const {system, run, goal, navigation, physics} = controlled();
    const done = run();
    await settle();
    system.update(.1);
    goal.redirect(0, [5.4,0,0]);
    system.update(.1);
    await settle();
    expect(system.status('agent').v).toBeCloseTo(1.6);
    navigation.findPath.mockResolvedValueOnce({reachable:true, path:[[0,0,0],[0,0,2],[5.8,0,0]]});
    goal.redirect(1, [5.8,0,0]);
    system.update(.1);
    await settle();
    expect(system.status('agent').v).toBe(0);
    physics.getPosition.mockReturnValue([5.5,0,0]);
    const calls = physics.moveCharacter.mock.calls.length;
    goal.redirect(2, [6,0,0]);
    system.update(.1);
    expect(physics.moveCharacter).toHaveBeenCalledTimes(calls);
    system.cancel('agent');
    await done;
  });

  it('honors owner loss and cancellation before the backend resolves', async () => {
    const {system, run, goal, release, navigation, physics} = controlled();
    const pending = Promise.withResolvers();
    navigation.findPath.mockReturnValue(pending.promise);
    await expect(run({owner:{}})).rejects.toThrow('MOVEMENT_NOT_OWNED');
    const done = run();
    expect(system.cancelOwned('agent', {})).toBe(false);
    release();
    expect(goal.redirect(0, [2,0,0]).status).toBe('closed');
    system.update(.01);
    await expect(done).resolves.toMatchObject({status:'cancelled', reason:'MOVEMENT_CONTROL_LOST'});
    pending.resolve({reachable:true, path:[[0,0,0],[5,0,0]], cost:5});
    await settle();
    system.update(.01);
    expect(physics.moveCharacter).not.toHaveBeenCalled();
    expect(system.isBusy('agent')).toBe(false);
  });

  it('does not touch a replacement actor under the same ID, even its request counter', async () => {
    const {system, run, store, record, physics} = controlled();
    const done = run();
    await settle();
    const replacement = {manifest:record.manifest, state:{}};
    store.get = () => replacement;
    system.update(.01);
    await expect(done).resolves.toMatchObject({status:'cancelled'});
    expect(physics.cancelCharacterMovement).not.toHaveBeenCalled();
    expect(physics.moveCharacter).not.toHaveBeenCalled();
    expect(replacement.state).toEqual({});
    expect(system.requestVersion('agent')).toBe(0);
  });

  it('cancelling an accepted but unplanned target never attaches evidence from the old route', async () => {
    const {system, run, goal, owner} = controlled();
    const done = run();
    await settle();
    goal.redirect(0, [0,0,2]);
    system.cancelOwned('agent', owner);
    expect(await done).toMatchObject({status:'cancelled', target:[0,0,2], revision:1,
      targetReached:false, projectedTarget:null, targetError:{horizontal:2}});
    expect(system.status('agent')).toMatchObject({target:[0,0,2], projectedTarget:null});
  });

  it('allows cancellation during the start event and closes the handle before an arrival callback', async () => {
    const stopped = controlled();
    stopped.system.events = {emit:name => {
      if (name === 'locomotion.started') stopped.system.cancel('agent');
    }};
    expect((await stopped.run()).status).toBe('cancelled');
    expect(stopped.system.isBusy('agent')).toBe(false);
    const {system, goal, run, physics} = controlled();
    const done = run();
    let attempt;
    system.events = {emit:name => {
      if (name === 'locomotion.arrived') attempt = goal.redirect(0, [1,0,0]);
    }};
    await settle();
    physics.getPosition.mockReturnValue([5,0,0]);
    system.update(.01);
    expect(attempt).toEqual({status:'closed'});
    await expect(done).resolves.toMatchObject({status:'arrived', revision:0, target:[5,0,0]});
  });

  it('never exposes receipt arrays to event listeners or strands a promise on listener failure', async () => {
    const {system, goal, run, physics} = controlled();
    const done = run();
    await settle();
    goal.redirect(0, [-1,0,0]);
    system.update(.01);
    await settle();
    system.events = {emit:(name, event) => {
      if (name !== 'locomotion.arrived') return;
      event.target[0] = 5;
      event.superseded[0].target[0] = -1;
      event.position[0] = 999;
    }};
    physics.getPosition.mockReturnValue([-1,0,0]);
    system.update(.01);
    await expect(done).resolves.toMatchObject({target:[-1,0,0], position:[-1,0,0],
      superseded:[{revision:0, target:[5,0,0]}]});

    const broken = controlled();
    const pending = broken.run();
    await settle();
    broken.system.events = {emit:() => { throw Error('LISTENER_FAILURE'); }};
    broken.physics.getPosition.mockReturnValue([5,0,0]);
    broken.system.update(.01);
    await expect(pending).rejects.toThrow('LISTENER_FAILURE');
    expect(broken.system.isBusy('agent')).toBe(false);
  });
});

describe('LocomotionSystem', () => {
  it('does not execute a stale route after static navigation changes',async()=>{
    const {system,physics,navigation}=createHarness();
    navigation.isRouteCurrent=vi.fn(()=>true);
    const pending=system.navigate('agent',[10,0,0],{replans:0});
    await settle();
    navigation.isRouteCurrent.mockReturnValue(false);
    system.update(.1);
    expect(physics.moveCharacter).not.toHaveBeenCalled();
    expect(physics.cancelCharacterMovement).toHaveBeenCalledWith('agent');
    await expect(pending).resolves.toMatchObject({status:'blocked',reason:'NAVIGATION_ROUTE_STALE'});
  });

  it('replans before moving when a static route becomes stale',async()=>{
    const {system,physics,navigation}=createHarness();
    navigation.findPath.mockResolvedValueOnce({reachable:true,path:[[0,0,0],[10,0,0]],cost:10,buildVersion:1});
    navigation.isRouteCurrent=route=>route.buildVersion===1;
    const pending=system.navigate('agent',[10,0,0],{replans:1});
    await settle();
    navigation.isRouteCurrent=route=>route.buildVersion===2;
    navigation.findPath.mockResolvedValueOnce({reachable:true,path:[[0,0,0],[0,0,2],[10,0,0]],cost:12,buildVersion:2});
    system.update(.1);
    expect(physics.moveCharacter).not.toHaveBeenCalled();
    await settle();
    expect(system.tasks.get('agent').route.buildVersion).toBe(2);
    system.update(.1);
    expect(physics.moveCharacter).toHaveBeenCalledTimes(1);
    system.cancel('agent');await pending;
  });

  it('isolates route requests that finish after replacement or cancellation',async()=>{
    const {system,navigation}=createHarness();
    let resolveFirst,resolveSecond;
    navigation.findPath.mockImplementationOnce(()=>new Promise(resolve=>resolveFirst=resolve))
      .mockImplementationOnce(()=>new Promise(resolve=>resolveSecond=resolve));
    const first=system.navigate('agent',[2,0,0]);
    const second=system.navigate('agent',[3,0,0]);
    resolveFirst({reachable:true,path:[[0,0,0],[2,0,0]],cost:2});
    await expect(first).resolves.toMatchObject({status:'cancelled',reason:'REPLACED'});
    expect(system.tasks.size).toBe(0);
    expect(system.cancel('agent')).toBe(true);
    resolveSecond({reachable:true,path:[[0,0,0],[3,0,0]],cost:3});
    await expect(second).resolves.toMatchObject({status:'cancelled',reason:'CANCELLED'});
    expect(system.tasks.size).toBe(0);expect(system.pendingRoutes.size).toBe(0);
  });

  it('replaces an active task for the same actor', async() => {
    const { system } = createHarness();
    const first = system.navigate('agent',[2,0,0]);
    await settle();

    const second = system.navigate('agent',[3,0,0]);
    await settle();

    await expect(first).resolves.toMatchObject({ status:'cancelled', reason:'REPLACED', target:[2,0,0] });
    expect(system.status('agent')).toMatchObject({ status:'moving', target:[3,0,0], step:1 });

    system.cancel('agent');
    await expect(second).resolves.toMatchObject({ status:'cancelled', reason:'CANCELLED' });
  });

  it('rejects unsafe movement parameters before creating a task', async() => {
    const { system, navigation } = createHarness();

    await expect(system.navigate('agent',[1,0,0],{ speed:0 })).rejects.toThrow('speed');
    await expect(system.navigate('agent',[1,0,0],{ accel:0 })).rejects.toThrow('accel');
    await expect(system.navigate('agent',[1,0,0],{ turn:0 })).rejects.toThrow('turn');
    await expect(system.navigate('agent',[1,0,0],{ replans:-1 })).rejects.toThrow('replans');
    await expect(system.navigate('agent',[1,0,0],{ stop:0 })).rejects.toThrow('stop');
    await expect(system.navigate('agent',[1,0,0],{ waypointTolerance:0 })).rejects.toThrow('waypointTolerance');
    await expect(system.navigate('agent',[1,0,0],{ timeout:0 })).rejects.toThrow('timeout');
    expect(navigation.findPath).not.toHaveBeenCalled();
  });

  it('accelerates toward the requested speed instead of jumping to it', async() => {
    const { system, physics } = createHarness();
    const pending = system.navigate('agent',[10,0,0],{ speed:4, accel:2 });
    await settle();

    system.update(0.1);

    expect(system.status('agent')).toMatchObject({ speed:4, v:0.2 });
    const desired = physics.moveCharacter.mock.calls[0][1];
    expect(desired[0]).toBeCloseTo(0.02,6);
    expect(desired[2]).toBe(0);
    system.cancel('agent');
    await pending;
  });

  it('does not overwrite a newer request submitted by a cancellation listener', async () => {
    const {system} = createHarness();
    const first = system.navigate('agent', [2,0,0]);
    await settle();
    let newest;
    system.events = {emit:name => {
      if (name === 'locomotion.cancelled' && !newest) newest = system.navigate('agent', [4,0,0]);
    }};
    const replaced = system.navigate('agent', [3,0,0]);
    await settle();
    expect(system.status('agent')).toMatchObject({status:'moving', target:[4,0,0]});
    system.cancel('agent');
    expect((await Promise.all([first, replaced, newest])).map(r => r.reason)).toEqual(['REPLACED','REPLACED','CANCELLED']);
  });

  it('reserves the projection offset inside a precise requested stop radius', async() => {
    const start=[0,0,0], snapped=[.10,.06,0], target=[.118,0,0];
    const {system,physics}=createHarness({route:{reachable:true,path:[start,snapped],end:{snapped},cost:.10}});
    let position=start;
    physics.getPosition.mockImplementation(()=>position);
    physics.moveCharacter.mockImplementation((_id,delta)=>{
      const movement=[delta[0],0,delta[2]];
      position=position.map((value,i)=>value+movement[i]);
      return {success:true,grounded:true,movement};
    });
    const pending=system.navigate('agent',target,{speed:.7,stop:.025,timeout:2,replans:0});
    await settle();
    for(let i=0;i<130&&system.tasks.size;i++)system.update(1/60);
    await expect(pending).resolves.toMatchObject({status:'arrived',targetReached:true,projectedReached:true,
      arrivalTolerance:{horizontal:.025}});
    expect(Math.abs(position[0]-target[0])).toBeLessThanOrEqual(.025);
  });

  it('brakes as the remaining route approaches stop distance', async() => {
    const { system } = createHarness();
    const pending = system.navigate('agent',[2,0,0],{ speed:4, accel:10, stop:0.2 });
    await settle();

    system.update(0.2);
    expect(system.status('agent').v).toBe(2);

    const task = system.tasks.get('agent');
    task.path = [[0,0,0],[0.25,0,0]];
    task.step = 1;
    system.update(0.1);

    expect(system.status('agent').v).toBeLessThan(2);
    system.cancel('agent');
    await pending;
  });

  it('limits turning by turn rate', async() => {
    const { system, physics } = createHarness();
    const pending = system.navigate('agent',[10,0,0],{ turn:1 });
    await settle();

    system.update(0.1);

    expect(physics.faceCharacter).toHaveBeenCalledTimes(1);
    const direction = physics.faceCharacter.mock.calls[0][1];
    expect(Math.atan2(-direction[0],-direction[2])).toBeCloseTo(-0.1,6);
    system.cancel('agent');
    await pending;
  });

  it('replans once from the current position and resets path execution state', async() => {
    const { system, physics, navigation } = createHarness();
    const pending = system.navigate('agent',[10,0,0],{ replans:1 });
    await settle();
    const task = system.tasks.get('agent');
    task.stuck = 2;
    task.v = 2;
    navigation.findPath.mockResolvedValueOnce({ reachable:true, path:[[2,0,0],[2,0,2],[10,0,0]], cost:12 });

    await system.replan(task,[2,0,0]);

    expect(navigation.findPath).toHaveBeenLastCalledWith([2,0,0],[10,0,0]);
    expect(physics.cancelCharacterMovement).toHaveBeenCalledWith('agent');
    expect(system.status('agent')).toMatchObject({ step:1, v:0, stuck:0, replanCount:1, waypointCount:3 });
    system.cancel('agent');
    await pending;
  });

  it('finishes blocked when the bounded replan cannot find a route', async() => {
    const { system, navigation } = createHarness();
    const pending = system.navigate('agent',[10,0,0],{ replans:1 });
    await settle();
    const task = system.tasks.get('agent');
    navigation.findPath.mockResolvedValueOnce({ reachable:false, reason:'NO_PATH', path:[], cost:null });

    await system.replan(task,[2,0,0]);

    await expect(pending).resolves.toMatchObject({ status:'blocked', reason:'NO_PATH' });
    expect(system.tasks.has('agent')).toBe(false);
  });

  it('preserves the navigation failure reason', async() => {
    const { system } = createHarness({ route:{ reachable:false, reason:'START_OFF_NAVMESH', path:[], cost:null } });
    await expect(system.navigate('agent',[1,0,0])).resolves.toMatchObject({
      status:'unreachable', reason:'START_OFF_NAVMESH'
    });
  });

  it('clears pending character movement on cancel', async() => {
    const { system, physics } = createHarness();
    const pending = system.navigate('agent',[2,0,0]);
    await settle();

    system.cancel('agent');

    expect(physics.cancelCharacterMovement).toHaveBeenCalledWith('agent');
    await expect(pending).resolves.toMatchObject({ status:'cancelled', reason:'CANCELLED' });
  });

  it('prefers locomotion timeout while a replan is pending', async() => {
    const { system } = createHarness();
    const pending = system.navigate('agent',[10,0,0],{ timeout:0.1, replans:1 });
    await settle();
    const task = system.tasks.get('agent');
    task.replanning = true;

    system.update(0.11);

    await expect(pending).resolves.toMatchObject({ status:'blocked', reason:'LOCOMOTION_TIMEOUT' });
  });

  it('does not advance when dt is zero', async() => {
    const { system, physics } = createHarness();
    const pending = system.navigate('agent',[2,0,0]);
    await settle();

    system.update(0);

    expect(physics.moveCharacter).not.toHaveBeenCalled();
    expect(system.status('agent')).toMatchObject({ time:0, step:1, stuck:0 });
    system.cancel('agent');
    await pending;
  });

  it('reports the latest physics evidence while moving', async() => {
    const { system } = createHarness();
    const pending = system.navigate('agent',[2,0,0]);
    await settle();

    system.update(0.1);

    expect(system.status('agent')).toMatchObject({
      status:'moving', grounded:true, hits:[{ id:'wall' }]
    });
    system.cancel('agent');
    await pending;
  });
});


it('does not skip a routed upper floor at the same horizontal coordinates',async()=>{
  const route={reachable:true,path:[[0,0,0],[2,0,0],[2,3,0],[0,3,0]],end:{snapped:[0,3,0]},cost:7};
  const {system}=createHarness({route});
  const moving=system.navigate('agent',[0,3,0]);await settle();
  expect(system.status('agent')).toMatchObject({status:'moving',step:1});
  system.cancel('agent');await expect(moving).resolves.toMatchObject({status:'cancelled'});
});
