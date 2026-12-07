import {describe,it,expect,vi} from 'vitest';
import {WorldNpcSystem,npcStateSchema} from '../../modules/world/runtime/WorldNpcSystem.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {teamGoalSchema,initTeam,validTeamProgress,teamView} from '../../modules/world/runtime/NpcTeamCoordinator.js';
import {initMission} from '../../modules/world/runtime/NpcMission.js';

const task=(id,candidates,goals,dependsOn=[])=>({id,candidates,dependsOn,mission:{kind:'mission',goals}});
const visit=(id,point=[1,0,0])=>({id,kind:'visit',destinations:[point]});
const observe=(id,targetId='beacon')=>({id,kind:'observe',targetId,maxAttempts:1});
const teamGoal=tasks=>({kind:'team',tasks});

function fixture(ids=['leader','a','b','c']){
  const store=new ObjectStore(),active=new Map(),positions=new Map();
  const locomotion={isBusy:id=>active.has(id),cancelOwned:vi.fn((id,owner)=>{
    if(active.get(id)?.owner!==owner)return false;active.delete(id);return true;
  })};
  const add=id=>store.add(id,{manifest:{type:'agent',actions:['navigate'],embodiment:{holdAnchor:{translation:[0,1,0]}}},active:true,state:{}});
  for(const id of ids)add(id);
  store.add('beacon',{manifest:{type:'prop'},active:true,state:{}});
  const world={store,ready:true,assertWritable(){},locomotion,interactions:{heldByAgent:()=>null},
    agents:{assertAvailable(){},canSee:vi.fn(()=>({visible:false}))},
    physics:{getPosition:id=>positions.get(id)??[0,0,0]},
    commands:{navigate:vi.fn((id,target,{owner})=>new Promise(resolve=>active.set(id,{owner,target,resolve})))}};
  const npcs=new WorldNpcSystem(world),set=(id,goal)=>npcs.command({operation:'set',actorId:id,config:{goal,intervalTicks:6}});
  const state=id=>npcs.status().actors.find(a=>a.actorId===id)?.team;
  const advance=n=>{for(let i=0;i<n;i++)npcs.update();};
  const arrive=async id=>{
    const route=active.get(id);positions.set(id,route.target);active.delete(id);route.resolve({status:'arrived'});await Promise.resolve();
  };
  return {world,npcs,active,positions,add,set,state,advance,arrive};
}

describe('team assignments and shared goal invariants',()=>{
  it('rejects cycles, worker self-targets, coordinator membership and occupied personal policies atomically',()=>{
    const f=fixture();
    const invalid=[
      teamGoal([task('one',['a'],[visit('v')],['two']),task('two',['b'],[visit('v')],['one'])]),
      teamGoal([task('one',['a'],[observe('v','a')])]),
      teamGoal([task('one',['leader'],[visit('v')])])
    ];
    f.set('leader',teamGoal([task('valid',['a'],[visit('v')])]));
    const original=structuredClone(f.state('leader'));
    for(const goal of invalid){expect(()=>f.set('leader',goal)).toThrow();expect(f.state('leader')).toEqual(original);}
    f.set('b',{kind:'patrol',waypoints:[[1,0,0]]});
    expect(()=>f.set('leader',teamGoal([task('one',['b'],[visit('v')])]))).toThrow();
    expect(f.state('leader')).toEqual(original);
  });

  it('does not double-assign workers across two teams, never bypasses the global decision or in-flight budget',async()=>{
    const ids=['leader1','leader2',...Array.from({length:12},(_,i)=>'w'+String(i).padStart(2,'0'))],f=fixture(ids);
    const workers=ids.slice(2);
    f.set('leader1',teamGoal(workers.slice(0,8).map((id,i)=>task('t'+i,[id],[visit('v')]))));
    f.set('leader2',teamGoal(workers.slice(4).map((id,i)=>task('s'+i,[id],[visit('v')]))));
    f.advance(1);expect(f.active.size).toBe(4);
    f.advance(1);expect(f.active.size).toBe(8);
    f.advance(1);expect(f.active.size).toBe(8);
    const rows=f.npcs.status().actors.filter(a=>a.teamAssignment);
    expect(rows).toHaveLength(12);expect(new Set(rows.map(a=>a.actorId)).size).toBe(12);
    expect(f.state('leader2').tasks.slice(0,4).every(t=>t.assignment===null)).toBe(true);
    for(let tick=0;tick<40;tick++){
      for(const id of [...f.active.keys()])await f.arrive(id);
      const calls=f.world.commands.navigate.mock.calls.length;
      f.advance(1);expect(f.active.size).toBeLessThanOrEqual(8);
      expect(f.world.commands.navigate.mock.calls.length-calls).toBeLessThanOrEqual(4);
      if(f.state('leader1').status==='completed'&&f.state('leader2').status==='completed')break;
    }
    expect(f.state('leader1').status).toBe('completed');expect(f.state('leader2').status).toBe('completed');
  });

  it('reassigns an interrupted read-only task, leaves explicit personal policy untouched, and rejects old receipts',async()=>{
    const f=fixture();
    f.set('leader',teamGoal([task('survey',['a','b'],[visit('v')])]));
    f.advance(1);const old=f.active.get('a');expect(old).toBeTruthy();
    f.set('a',{kind:'patrol',waypoints:[[4,0,0]]});
    expect(f.state('leader').tasks[0].attempts).toEqual([{actorId:'a',reason:'member-unavailable'}]);
    old.resolve({status:'arrived'});await Promise.resolve();f.advance(1);
    expect(f.state('leader').tasks[0].assignment.actorId).toBe('b');
    expect(f.world.store.get('a').npc.config.goal.kind).toBe('patrol');
    expect(f.active.get('a').target).toEqual([4,0,0]);
    await f.arrive('b');f.advance(2);
    expect(f.state('leader').status).toBe('completed');
    expect(f.active.get('a').target).toEqual([4,0,0]);
  });

  it('retires deleted members and invalidates unfinished target identity even after ID reuse',()=>{
    const f=fixture();
    f.set('leader',teamGoal([task('first',['a','b'],[visit('v')]),task('observe',['c'],[observe('v')],['first'])]));
    f.advance(1);f.npcs.forget('a');f.world.store.delete('a');f.add('a');
    f.npcs.forget('beacon');f.world.store.delete('beacon');f.world.store.add('beacon',{manifest:{type:'prop'},active:true});
    f.advance(1);
    expect(f.state('leader').tasks).toMatchObject([{assignment:{actorId:'b'},attempts:[{actorId:'a'}]},{status:'failed',failure:'target-removed',assignment:null}]);
    expect(f.npcs.status().actors.some(a=>a.actorId==='a')).toBe(false);
    expect(npcStateSchema.safeParse(f.world.store.get('leader').npc).success).toBe(true);
  });

  it('never transfers a side-effecting task to another worker after interruption',()=>{
    const f=fixture();
    f.world.store.add('payload',{manifest:{id:'package',physics:{body:'dynamic',mass:1,colliders:[{shape:'box',halfExtents:[.1,.1,.1]}]}},active:true,state:{}});
    f.world.agents.reserveTarget=()=>({acquired:false,reason:'TARGET_RESERVED'});
    f.set('leader',teamGoal([task('collect',['a','b'],[{id:'pick',kind:'pickup',targetId:'payload'}])]));
    f.advance(1);expect(f.state('leader').tasks[0].assignment.actorId).toBe('a');
    f.npcs.command({operation:'remove',actorId:'a'});f.advance(30);
    expect(f.state('leader')).toMatchObject({status:'failed',tasks:[{status:'failed',failure:'member-unavailable',assignment:{actorId:'a'},attempts:[]}]});
    expect(f.npcs.status().actors.some(a=>a.actorId==='b')).toBe(false);
  });

  it('rejects persisted duplicate active assignments, impossible dependencies and evidence attributed to nonmembers',()=>{
    const goal=teamGoalSchema.parse(teamGoal([task('first',['a','b'],[visit('v')]),task('second',['a','b'],[visit('v')]),task('third',['c'],[visit('v')],['first'])]));
    const p=initTeam(goal),assign=i=>({actorId:'a',progress:initMission(goal.tasks[i].mission)});
    p.tasks[0].assignment=assign(0);p.tasks[1].assignment=assign(1);
    expect(validTeamProgress(goal,p)).toBe(false);
    p.tasks[1].assignment=null;p.tasks[2].assignment={actorId:'c',progress:initMission(goal.tasks[2].mission)};
    expect(validTeamProgress(goal,p)).toBe(false);
    p.tasks[2].assignment=null;p.tasks[0].assignment.actorId='stranger';
    expect(validTeamProgress(goal,p)).toBe(false);
    p.tasks[0].assignment.actorId='a';
    expect(validTeamProgress(goal,p)).toBe(true);
    expect(teamView(goal,p).tasks.map(t=>t.status)).toEqual(['running','ready','waiting']);
  });
});

it('removing a coordinator cancels only its transient workers and leaves unrelated teams and personal policies intact',async()=>{
  const f=fixture(['leader1','leader2','a','b','c']);
  f.set('leader1',teamGoal([task('one',['a'],[visit('v')])]));
  f.set('leader2',teamGoal([task('two',['b'],[visit('v')])]));
  f.set('c',{kind:'patrol',waypoints:[[3,0,0]]});f.advance(1);
  const old=f.active.get('a'),other=f.active.get('b'),personal=f.active.get('c');
  f.npcs.command({operation:'remove',actorId:'leader1'});
  expect(f.active.has('a')).toBe(false);
  expect(f.active.get('b')).toBe(other);expect(f.active.get('c')).toBe(personal);
  expect(f.world.store.get('a').npc).toBeUndefined();
  old.resolve({status:'arrived'});await Promise.resolve();f.advance(1);
  expect(f.npcs.status().actors.some(a=>a.actorId==='a'||a.actorId==='leader1')).toBe(false);
  await f.arrive('b');f.advance(2);expect(f.state('leader2').status).toBe('completed');
});
