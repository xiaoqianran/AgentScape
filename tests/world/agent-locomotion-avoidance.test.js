import {describe,it,expect,vi} from 'vitest';
import {LocomotionSystem} from '../../modules/world/runtime/systems/LocomotionSystem.js';

describe('multi-agent local steering',()=>{
  it('gives deterministic opposite world-space passing directions to head-on agents',async()=>{
    const positions=new Map([['agent_a',[0,0,0]],['agent_b',[0,0,-.72]]]);
    const records=new Map([...positions.keys()].map(id=>[id,{manifest:{type:'agent',actions:['navigate'],physics:{body:'kinematic',colliders:[{shape:'capsule',radius:.32,halfHeight:.53}]}},active:true,state:{}}]));
    const store={has:id=>records.has(id),get:id=>records.get(id),list:()=>[...records],entries:()=>records.entries()};
    const desired=new Map(),physics={
      getPosition:id=>positions.get(id),getRotation:()=>[0,0,0,1],faceCharacter:vi.fn(()=>true),cancelCharacterMovement:vi.fn(),
      moveCharacter:(id,translation)=>{
        desired.set(id,[...translation]);const p=positions.get(id);positions.set(id,[p[0]+translation[0],p[1]+translation[1],p[2]+translation[2]]);
        return {success:true,grounded:true,movement:[...translation],collisions:[]};
      }
    };
    const navigation={findPath:vi.fn(async(start,target)=>({reachable:true,path:[start,target],cost:5}))};
    const system=new LocomotionSystem({store,physics,navigation});
    const a=system.navigate('agent_a',[0,0,-5]),b=system.navigate('agent_b',[0,0,5]);
    await Promise.resolve();await Promise.resolve();
    system.update(.1);
    expect(desired.get('agent_a')[0]).toBeGreaterThan(0);
    expect(desired.get('agent_b')[0]).toBeLessThan(0);
    expect(system.status('agent_a')).toMatchObject({status:'moving',avoidanceCount:1});
    expect(system.status('agent_b')).toMatchObject({status:'moving',avoidanceCount:1});
    system.cancel('agent_a');system.cancel('agent_b');await Promise.all([a,b]);
  });
  it('does not change a single-agent route or movement vector',async()=>{
    const record={manifest:{type:'agent',actions:['navigate'],physics:{body:'kinematic'}},active:true,state:{}};
    const store={has:id=>id==='agent_a',get:()=>record,list:()=>[['agent_a',record]],entries:()=>[['agent_a',record]][Symbol.iterator]()};
    const physics={getPosition:()=>[0,0,0],getRotation:()=>[0,0,0,1],faceCharacter:vi.fn(),moveCharacter:vi.fn(()=>({success:true,grounded:true,movement:[.1,0,0],collisions:[]})),cancelCharacterMovement:vi.fn()};
    const navigation={findPath:async(start,end)=>({reachable:true,path:[start,end],cost:1})};
    const system=new LocomotionSystem({store,physics,navigation}),pending=system.navigate('agent_a',[5,0,0]);
    await Promise.resolve();await Promise.resolve();system.update(.1);
    expect(physics.moveCharacter.mock.calls[0][1][2]).toBe(0);
    expect(system.status('agent_a').avoidanceCount).toBe(0);
    system.cancel('agent_a');await pending;
  });
});

it('ignores agents on separate floors and preserves scaled body clearances',()=>{
  const capsule={shape:'capsule',radius:.32,halfHeight:.53,translation:[0,.85,0]};
  const manifest={type:'agent',physics:{colliders:[capsule]}};
  const records=new Map([['a',{manifest,physicsScale:1}],['b',{manifest,physicsScale:1}],['c',{manifest,physicsScale:2}]]);
  const positions=new Map([['a',[0,0,0]],['b',[0,3,-.1]],['c',[0,0,-1.4]]]);
  const system=new LocomotionSystem({store:{entries:()=>records.entries()},physics:{getPosition:id=>positions.get(id)}});
  system.rebuildAgentIndex();
  expect(system.agentAvoidance('a',[0,0,0],[0,-1]).neighbors).toBe(1);
  expect(system.agentPositions.get('c').radius).toBeCloseTo(.64);
  records.delete('c');system.rebuildAgentIndex();
  expect(system.agentAvoidance('a',[0,0,0],[0,-1])).toEqual({x:0,z:-1,neighbors:0});
});

it('brakes a closing same-direction follower without unnecessary lateral steering',()=>{
 const positions=new Map([['follower',[0,0,0]],['leader',[0,0,-1.2]]]);
 const records=new Map([...positions.keys()].map(id=>[id,{manifest:{type:'agent',physics:{colliders:[{shape:'capsule',radius:.32,halfHeight:.53}]}},active:true}]));
 const system=new LocomotionSystem({store:{entries:()=>records.entries()},physics:{getPosition:id=>positions.get(id)}});
 system.tasks.set('follower',{path:[[0,0,-5]],step:0,v:3});
 system.tasks.set('leader',{path:[[0,0,-5]],step:0,v:1});
 system.rebuildAgentIndex();
 const steering=system.agentAvoidance('follower',[0,0,0],[0,-1]);
 expect(steering).toMatchObject({x:0,z:-1,neighbors:1});
 expect(steering.speedLimit).toBeGreaterThan(1);
 expect(steering.speedLimit).toBeLessThan(2);
 // The same snapshot continues to steer deterministically if iteration order changes.
 expect(system.agentAvoidance('follower',[99,0,99],[0,-1])).toEqual(steering);
});

it('assigns one deterministic yielding actor at a predicted perpendicular crossing and ignores nonintersecting segments',()=>{
 const positions=new Map([['a',[-1.2,0,0]],['b',[0,0,1.2]]]);
 const records=new Map([...positions.keys()].map(id=>[id,{manifest:{type:'agent',physics:{colliders:[{shape:'capsule',radius:.32,halfHeight:.53}]}},active:true}]));
 const system=new LocomotionSystem({store:{entries:()=>records.entries()},physics:{getPosition:id=>positions.get(id)}});
 system.tasks.set('a',{path:[[3,0,0]],step:0,v:1.8,speed:1.8});
 system.tasks.set('b',{path:[[0,0,-3]],step:0,v:1.8,speed:1.8});
 system.rebuildAgentIndex();
 expect(system.agentAvoidance('a',positions.get('a'),[1,0])).not.toHaveProperty('crossingYield');
 expect(system.agentAvoidance('b',positions.get('b'),[0,-1])).toMatchObject({crossingYield:true,neighbors:1,x:0,z:-1});
 system.tasks.get('a').path=[[-.8,0,0]];system.rebuildAgentIndex();
 expect(system.agentAvoidance('b',positions.get('b'),[0,-1])).not.toHaveProperty('crossingYield');
});

it('uses actual leader movement rather than requested speed when a queue stops',()=>{
 const positions=new Map([['follower',[0,0,0]],['leader',[0,0,-.86]]]);
 const records=new Map([...positions.keys()].map(id=>[id,{manifest:{type:'agent',physics:{colliders:[{shape:'capsule',radius:.32,halfHeight:.53}]}},active:true}]));
 const system=new LocomotionSystem({store:{entries:()=>records.entries()},physics:{getPosition:id=>positions.get(id)}});
 system.tasks.set('follower',{path:[[0,0,-5]],step:0,v:2,speed:2});
 system.tasks.set('leader',{path:[[0,0,-5]],step:0,v:2,speed:2,measuredSpeed:0});
 system.rebuildAgentIndex();
 expect(system.agentAvoidance('follower',[0,0,0],[0,-1])).toMatchObject({following:true,speedLimit:0,x:0,z:-1});
 system.tasks.get('leader').measuredSpeed=1;system.rebuildAgentIndex();
 expect(system.agentAvoidance('follower',[0,0,0],[0,-1]).speedLimit).toBeCloseTo(1);
});
