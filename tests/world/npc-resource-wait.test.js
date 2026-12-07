import {describe,it,expect,vi} from 'vitest';
import {exclusiveWaitCycles,RESOURCE_WAIT_LIMIT} from '../../modules/world/runtime/NpcResourceWait.js';
import {WorldNpcSystem,npcStateSchema} from '../../modules/world/runtime/WorldNpcSystem.js';
import {WorldAgentSystem} from '../../modules/world/runtime/WorldAgentSystem.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {teamGoalSchema} from '../../modules/world/runtime/NpcTeamCoordinator.js';
import {missionGoalSchema,initMission,validMissionProgress} from '../../modules/world/runtime/NpcMission.js';
import {sourceSupportEvidence,verifyCarryOperation} from '../../modules/world/runtime/NpcMissionCarry.js';

function fixture(){
  const store=new ObjectStore();
  for(const id of ['leader','a','b','c'])store.add(id,{manifest:{type:'agent',actions:['navigate'],embodiment:{holdAnchor:{translation:[0,1,0]}}},active:true,state:{}});
  for(const id of ['cargo_a','cargo_b'])store.add(id,{manifest:{id:'cargo',physics:{body:'dynamic',mass:1,colliders:[{shape:'box',halfExtents:[.1,.1,.1]}]}},active:true,state:{}});
  store.add('station',{manifest:{surfaces:[{id:'top'}]},active:true,state:{}});
  const held=new Map();
  const world={store,ready:true,assertWritable(){},
    physics:{getPosition:()=>[0,0,0]},locomotion:{isBusy:()=>false},
    interactions:{heldByAgent:id=>held.get(id)??null},commands:{approachAndPickup:vi.fn(async()=>({status:'pickup-blocked'}))}};
  const agents=new WorldAgentSystem(world);world.agents=agents;
  agents.canSee=vi.fn(()=>({visible:true,position:[0,0,0]}));
  const npcs=new WorldNpcSystem(world);
  const set=(id,goals)=>npcs.command({operation:'set',actorId:id,config:{goal:{kind:'mission',goals},intervalTicks:6}});
  const hold=(actorId,objectId)=>{
    held.set(actorId,objectId);store.get(objectId).state.heldBy={kind:'agent',id:actorId,anchor:'hold'};
  };
  const release=(actorId)=>{
    const objectId=held.get(actorId);
    if(objectId)delete store.get(objectId).state.heldBy;
    held.delete(actorId);
  };
  const state=id=>store.get(id).npc;
  return {world,agents,npcs,set,state,hold,release};
}
const pickup=(targetId,id='pick')=>({id,kind:'pickup',targetId});
const place=(objectId,id='place')=>({id,kind:'place',targetId:'station',objectId,surfaceId:'top'});
describe('resource wait ownership',()=>{
  it('finds directed cycles without mistaking acyclic queues or self edges for cycles, against an independent reachability oracle',()=>{
    let seed=7113;
    const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
    for(let trial=0;trial<500;trial++){
      const n=2+rand()%24,ids=Array.from({length:n},(_,i)=>'a'+i),edges=new Map();
      for(const id of ids){const next=rand()%(n+2);if(next<n)edges.set(id,ids[next]);}
      const expected=new Set();
      for(const id of ids){
        let next=edges.get(id),hops=1;
        while(next!==undefined&&next!==id&&hops<=n){next=edges.get(next);hops++;}
        if(next===id&&hops>1)expected.add(id);
      }
      const cycles=exclusiveWaitCycles(edges);
      expect(new Set(cycles.flat())).toEqual(expected);
      for(const cycle of cycles){expect(cycle.length).toBeGreaterThanOrEqual(2);expect(cycle.every(id=>cycle.includes(edges.get(id)))).toBe(true);}
    }
  });
  it('does not report a custody cycle when a ready observation can release the dependency',()=>{
    const f=fixture();f.hold('a','cargo_a');f.hold('b','cargo_b');
    f.set('a',[pickup('cargo_b'),{id:'observe',kind:'observe',targetId:'station'}]);
    f.set('b',[pickup('cargo_a')]);
    f.npcs.update();
    expect(f.state('a').missionProgress[0].lastFailure).toBeNull();
    expect(f.state('a').missionProgress[1].evidence).toMatchObject({kind:'observe'});
    expect(f.state('b').missionProgress[0].resourceWait).toMatchObject({reason:'payload-held',ownerId:'a',ticks:1});
    expect(f.state('b').missionProgress[0].lastFailure).toBeNull();
  });
  it('persists bounded wait, times out exactly once and never revokes an unrelated reservation or cargo',()=>{
    const f=fixture();
    const lease=f.agents.reserveTarget('b','cargo_a','manual');
    expect(lease.acquired).toBe(true);
    f.set('a',[pickup('cargo_a')]);
    for(let i=0;i<RESOURCE_WAIT_LIMIT-1;i++)f.npcs.update();
    const p=f.state('a').missionProgress[0];
    expect(p).toMatchObject({lastFailure:null,failedAttempts:0,resourceWait:{reason:'target-reserved',ownerId:'b',ticks:RESOURCE_WAIT_LIMIT-1}});
    expect(npcStateSchema.safeParse(f.state('a')).success).toBe(true);
    const saved=JSON.parse(JSON.stringify(f.state('a')));f.npcs.restore('a',saved);
    f.npcs.update();f.npcs.update();
    expect(f.state('a').missionProgress[0]).toMatchObject({lastFailure:'resource-timeout',failedAttempts:0,resourceWait:{ticks:RESOURCE_WAIT_LIMIT}});
    expect(lease.isCurrent()).toBe(true);
    expect(f.world.commands.approachAndPickup).not.toHaveBeenCalled();
    expect(npcStateSchema.safeParse(f.state('a')).success).toBe(true);
    const forged=structuredClone(f.state('a'));forged.missionProgress[0].resourceWait.ticks--;
    expect(npcStateSchema.safeParse(forged).success).toBe(false);
    lease.release();
  });
  it('resumes when an ordinary external resource wait clears instead of prematurely failing',()=>{
    const f=fixture(),lease=f.agents.reserveTarget('b','cargo_a','manual');
    f.set('a',[pickup('cargo_a')]);for(let i=0;i<40;i++)f.npcs.update();
    expect(f.state('a').missionProgress[0].resourceWait.ticks).toBe(40);
    lease.release();f.npcs.update();
    expect(f.state('a').missionProgress[0].resourceWait).toBeUndefined();
    expect(f.world.commands.approachAndPickup).toHaveBeenCalledTimes(1);
  });
  it('times out a team assignment blocked by a candidate carrying unrelated cargo without taking the cargo',()=>{
    const f=fixture();f.hold('b','cargo_b');
    f.npcs.command({operation:'set',actorId:'leader',config:{goal:{kind:'team',tasks:[
      {id:'delivery',candidates:['b'],mission:{kind:'mission',goals:[pickup('cargo_a')]}}
    ]}}});
    for(let i=0;i<RESOURCE_WAIT_LIMIT;i++)f.npcs.update();
    const entry=f.state('leader').teamProgress.tasks[0];
    expect(entry).toMatchObject({assignment:null,failure:'resource-timeout',resourceWait:{reason:'worker-cargo',resourceId:'cargo_b',ownerId:'b',ticks:RESOURCE_WAIT_LIMIT}});
    expect(f.world.interactions.heldByAgent('b')).toBe('cargo_b');
    expect(npcStateSchema.safeParse(f.state('leader')).success).toBe(true);
  });
});
describe('source-mediated relay admission',()=>{
  const plan=()=>({kind:'team',tasks:[
    {id:'send',candidates:['a'],mission:{kind:'mission',goals:[pickup('cargo_a'),{...place('cargo_a'),dependsOn:['pick']}]}},
    {id:'receive',candidates:['b'],dependsOn:['send'],handoffFrom:'send',mission:{kind:'mission',goals:[
      {...pickup('cargo_a'),fromSupport:{targetId:'station',surfaceId:'top'}}
    ]}}
  ]});
  it('admits only an unambiguous donor terminal release and distinct receiving worker with matching source',()=>{
    expect(teamGoalSchema.safeParse(plan()).success).toBe(true);
    const variants=[
      p=>{p.tasks[1].candidates=['a'];},
      p=>{p.tasks[1].dependsOn=[];},
      p=>{p.tasks[1].mission.goals[0].targetId='cargo_b';},
      p=>{p.tasks[1].mission.goals[0].fromSupport.surfaceId='other';},
      p=>{delete p.tasks[1].mission.goals[0].fromSupport;},
      p=>{p.tasks[0].mission.goals.push({id:'extra',kind:'observe',targetId:'station'});},
      p=>{p.tasks.push({...structuredClone(p.tasks[1]),id:'other',candidates:['c']});}
    ];
    for(const mutate of variants){const p=plan();mutate(p);expect(teamGoalSchema.safeParse(p).success).toBe(false);}
    const f=fixture(),p=plan();p.tasks[0].mission.goals[1].surfaceId='missing';p.tasks[1].mission.goals[0].fromSupport.surfaceId='missing';
    expect(()=>f.npcs.command({operation:'set',actorId:'leader',config:{goal:p}})).toThrow();
  });
  it('requires a live dynamic supported object before pickup and rejects missing or mismatched saved source proof',()=>{
    const f=fixture(),source={targetId:'station',surfaceId:'top'},world=f.world;
    world.physics.manipulationBody=vi.fn(()=>({body:'dynamic'}));
    world.physics.getMotion=vi.fn(()=>({sleeping:true}));
    world.physics.articulationContacts=vi.fn(()=>[{external:true,target:{objectId:'station'},activeContactCount:1,normal:[0,-1,0],minDistance:0}]);
    world.spatial={supportGeometry:vi.fn(()=>({supported:true}))};world.interactions.isHeld=vi.fn(()=>false);
    const proof=()=>sourceSupportEvidence(world,'cargo_a',source);
    expect(proof()).toMatchObject({...source,contactVerified:true});
    world.physics.articulationContacts.mockReturnValue([]);expect(proof()).toBeNull();
    world.physics.articulationContacts.mockReturnValue([{external:true,target:{objectId:'station'},activeContactCount:1,normal:[0,-1,0],minDistance:0}]);
    world.spatial.supportGeometry.mockReturnValue({supported:false});expect(proof()).toBeNull();
    world.spatial.supportGeometry.mockReturnValue({supported:true});f.hold('a','cargo_a');expect(proof()).toBeNull();
    const goal=missionGoalSchema.parse({kind:'mission',goals:[{...pickup('cargo_a'),fromSupport:source}]}),progress=initMission(goal);
    progress[0].evidence={kind:'pickup',targetId:'cargo_a',carry:{objectId:'cargo_a',position:[0,1,0],anchorError:0,attachment:'kinematic-anchor',graspVerified:false}};
    expect(validMissionProgress(goal,progress)).toBe(false);
    progress[0].evidence.sourceSupport={...source,contactVerified:true,position:[0,1,0]};expect(validMissionProgress(goal,progress)).toBe(true);
    progress[0].evidence.sourceSupport.surfaceId='wrong';expect(validMissionProgress(goal,progress)).toBe(false);
    world.physics.manipulationBody.mockReturnValue({body:'kinematic'});world.physics.anchorPose=()=>({position:[0,0,0]});world.interactions.holdAnchor=()=>({});
    const object=world.store.get('cargo_a'),effect={kind:'pickup',targetId:'cargo_a',objectId:'cargo_a',record:object,object,fromSupport:source,sourceRecord:world.store.get('station')};
    expect(verifyCarryOperation(world,'a',effect,{status:'held',actorId:'a',targetId:'cargo_a'})).toBeNull();
  });
});
