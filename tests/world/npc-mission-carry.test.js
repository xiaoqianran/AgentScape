import {describe,it,expect,vi} from 'vitest';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {validCarryGoal,carryEvidence,verifyCarryOperation} from '../../modules/world/runtime/NpcMissionCarry.js';
import {missionGoalSchema,missionProgressSchema,initMission,validMissionProgress,completeVisit} from '../../modules/world/runtime/NpcMission.js';
import {WorldAgentSystem} from '../../modules/world/runtime/WorldAgentSystem.js';
import {InteractionSystem} from '../../modules/world/runtime/systems/InteractionSystem.js';

function fixture(){
  const store=new ObjectStore();
  const object={manifest:{id:'package',physics:{body:'dynamic',mass:1,colliders:[{shape:'box',halfExtents:[.1,.1,.1]}]}},
    state:{heldBy:{kind:'agent',id:'porter',anchor:'hold'}},active:true};
  const support={manifest:{surfaces:[{id:'top'}]},state:{},active:true};
  store.add('payload',object);store.add('station',support);
  const world={store,physics:{getPosition:vi.fn(()=>[1,1,0]),manipulationBody:vi.fn(()=>({body:'kinematic'})),
    anchorPose:vi.fn(()=>({position:[1,1,0]})),getMotion:vi.fn(()=>({sleeping:true,linearSpeed:0,angularSpeed:0})),
    articulationContacts:vi.fn(()=>[{external:true,target:{objectId:'station'},activeContactCount:1,normal:[0,-1,0],minDistance:0}])},
    interactions:{heldByAgent:vi.fn(()=> 'payload'),isHeld:vi.fn(()=>false),holdAnchor:vi.fn(()=>({translation:[0,1,0]}))},
    spatial:{supportGeometry:vi.fn(()=>({supported:true,surfaceId:'top'}))}};
  const pickup={kind:'pickup',targetId:'payload',objectId:'payload',record:object,object};
  const place={kind:'place',targetId:'station',objectId:'payload',record:support,object,surfaceId:'top'};
  return {world,object,support,pickup,place};
}
describe('independent carry verification',()=>{
  it('rejects stale identity, a wrong owner, absent body and bad anchor even with a successful pickup receipt',()=>{
    const {world,object,pickup}=fixture(),receipt={status:'held',actorId:'porter',targetId:'payload'};
    const proof=()=>verifyCarryOperation(world,'porter',pickup,receipt);
    expect(proof()).toMatchObject({kind:'pickup',carry:{objectId:'payload',anchorError:0,graspVerified:false}});
    world.physics.anchorPose.mockReturnValue({position:[1.2,1,0]});expect(proof()).toBeNull();
    world.physics.anchorPose.mockReturnValue({position:[1,1,0]});
    world.physics.manipulationBody.mockReturnValue({body:'dynamic'});expect(proof()).toBeNull();
    world.physics.manipulationBody.mockReturnValue({body:'kinematic'});
    object.state.heldBy.id='other';expect(proof()).toBeNull();
    object.state.heldBy.id='porter';world.store.delete('payload');world.store.add('payload',{...object});
    expect(proof()).toBeNull();
  });
  it('requires current solver contact, correct support, release and stillness rather than a placement receipt alone',()=>{
    const {world,object,place}=fixture();
    delete object.state.heldBy;world.interactions.heldByAgent.mockReturnValue(null);
    world.physics.manipulationBody.mockReturnValue({body:'dynamic'});
    const receipt={status:'placed',actorId:'porter',targetId:'station',heldId:'payload',settled:true,supportVerified:true,support:{surfaceId:'top'}};
    const proof=()=>verifyCarryOperation(world,'porter',place,receipt);
    expect(proof()).toMatchObject({kind:'place',surfaceId:'top',contactVerified:true,settled:true});
    world.physics.articulationContacts.mockReturnValue([]);expect(proof()).toBeNull();
    world.physics.articulationContacts.mockReturnValue([{external:true,target:{objectId:'station'},activeContactCount:1,normal:[1,0,0],minDistance:0}]);expect(proof()).toBeNull();
    world.physics.articulationContacts.mockReturnValue([{external:true,target:{objectId:'station'},activeContactCount:1,normal:[0,-1,0],minDistance:0}]);
    world.physics.getMotion.mockReturnValue({sleeping:false,linearSpeed:1,angularSpeed:0});expect(proof()).toBeNull();
    world.physics.getMotion.mockReturnValue({sleeping:true,linearSpeed:0,angularSpeed:0});
    world.spatial.supportGeometry.mockReturnValue({supported:false});expect(proof()).toBeNull();
    world.spatial.supportGeometry.mockReturnValue({supported:true,surfaceId:'top'});
    receipt.heldId='wrong';expect(proof()).toBeNull();
    receipt.heldId='payload';receipt.support.surfaceId='wrong';expect(proof()).toBeNull();
  });
  it('admits only physically eligible objects and real surfaces, rejects fabricated durable carry evidence',()=>{
    const {world,object}=fixture();
    expect(validCarryGoal(world,{kind:'pickup',targetId:'payload'})).toBe(true);
    expect(validCarryGoal(world,{kind:'place',targetId:'station',objectId:'payload',surfaceId:'missing'})).toBe(false);
    object.manifest.physics.mass=100;
    expect(validCarryGoal(world,{kind:'pickup',targetId:'payload'})).toBe(false);
    object.manifest.physics.mass=1;
    const mission=missionGoalSchema.parse({kind:'mission',goals:[{id:'walk',kind:'visit',carrying:'payload',destinations:[[0,0,0]]}]});
    const progress=initMission(mission),[goal]=mission.goals,[entry]=progress;
    expect(completeVisit(goal,entry,0,[0,0,0])).toBe(false);
    expect(completeVisit(goal,entry,0,[0,0,0],carryEvidence(world,'porter','payload',object))).toBe(true);
    expect(validMissionProgress(mission,missionProgressSchema.parse(progress))).toBe(true);
    entry.evidence.carry.anchorError=.13;expect(missionProgressSchema.safeParse(progress).success).toBe(false);
    entry.evidence.carry.anchorError=0;entry.evidence.carry.objectId='wrong';expect(validMissionProgress(mission,missionProgressSchema.parse(progress))).toBe(false);
  });
});

it('validates the externally owned pickup lease and cancels before navigation when its owner is replaced',async()=>{
  const store=new ObjectStore();
  store.add('porter',{manifest:{type:'agent'},active:true});
  store.add('payload',{manifest:{type:'prop'},active:true,state:{}});
  const agents=new WorldAgentSystem({store});
  const system=Object.create(InteractionSystem.prototype);system.agentCoordinator=agents;system.store=store;
  system.assertAgentCarryable=()=>store.get('payload');system.manipulationEpoch=0;
  let version=0,resolve;system.locomotion={requestVersion:()=>version};
  system.findPickupPlan=()=>new Promise(r=>resolve=r);
  system.navigateToPose=vi.fn();
  const reservation=agents.reserveTarget('porter','payload','npc-mission');
  const run=system.approachAndPickup('porter','payload',{reservation,owner:{},signal:new AbortController().signal});
  version++;resolve({pose:{status:'approach-pose',position:[1,0,0]}});
  await expect(run).resolves.toMatchObject({status:'pickup-blocked',reason:'ACTION_CANCELLED_OR_TARGET_REMOVED'});
  expect(system.navigateToPose).not.toHaveBeenCalled();
  expect(reservation.isCurrent()).toBe(true);
  reservation.release();
  await expect(system.approachAndPickup('porter','payload',{reservation,owner:{}})).rejects.toThrow();
});
