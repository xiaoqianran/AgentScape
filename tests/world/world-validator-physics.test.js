import {describe,it,expect,vi} from 'vitest';
import * as THREE from 'three';
import {createRapierPhysicsSystem} from '../helpers/createRapierPhysicsSystem.js';
import {createJoltPhysicsSystem} from '../helpers/createJoltPhysicsSystem.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {SpatialSystem} from '../../modules/world/runtime/systems/SpatialSystem.js';
import {WorldValidator} from '../../modules/world/verification/WorldValidator.js';
import {RepairEngine} from '../../modules/world/verification/RepairEngine.js';
import {compileWorldAcceptance,evaluateWorldAcceptance} from '../../modules/world/verification/WorldAcceptance.js';

const box=(halfExtents,translation=[0,0,0])=>({shape:'box',halfExtents,translation});
async function open(factory){
  const physics=factory();await physics.init();
  const store=new ObjectStore(),spatial=new SpatialSystem({store});
  const runtime={physics,store,spatial,sceneGraph:{update:()=>[],list:()=>[],changed:()=>{}},
    interactions:{isHeld:()=>false,supports:()=>true,move:vi.fn((id,p)=>{store.get(id).object.position.fromArray(p);physics.setPosition(id,p);})},
    snapshot:()=>({}),restoreSnapshot:vi.fn()};
  runtime.validator=new WorldValidator(runtime);
  const add=(id,colliders,position,options={})=>{
    const object=new THREE.Group();
    for(const shape of colliders){
      const mesh=new THREE.Mesh(new THREE.BoxGeometry(...(shape.halfExtents||[.5,.5,.5]).map(v=>v*2)));
      mesh.position.fromArray(shape.translation||[0,0,0]);object.add(mesh);
    }
    object.position.fromArray(position);object.updateMatrixWorld(true);
    const manifest={id,type:'prop',actions:[],capabilityLevel:'physical',physics:{body:'fixed',colliders,...options}};
    store.add(id,{id,object,manifest});
    physics.addObject(id,manifest,object);
  };
  return {runtime,add,physics};
}
describe.each([['Rapier',createRapierPhysicsSystem],['Jolt',createJoltPhysicsSystem]])('%s loaded geometry',(_name,factory)=>{
  it('accepts the open corner of an L-shape and rejects fixed wall penetration',async()=>{
    const {runtime,add,physics}=await open(factory);
    try{
      add('frame',[box([.5,.5,.1],[0,0,-.4]),box([.1,.5,.5],[-.4,0,0])],[0,-2,0]);
      add('item',[box([.1,.1,.1])],[.3,-2,.3]);
      expect(runtime.spatial.overlapPairs()).toHaveLength(1);
      const clean=runtime.validator.run();
      expect(clean.physics).toMatchObject({status:'verified',penetrations:[],unknown:[]});
      expect(clean.hard).toEqual([]);
      const stale={hard:[{code:'P_OVERLAP',object:'item',other:'frame'}],counts:{hard:1,advisory:0}};
      expect((await new RepairEngine(runtime).repair(stale)).applied).toEqual([]);
      expect(runtime.interactions.move).not.toHaveBeenCalled();
      runtime.sceneGraph.list=()=>[{subject:'item',predicate:'INSIDE',object:'frame'}];
      runtime.interactions.move('item',[-.25,-2,.3]);
      const collision=runtime.validator.run();
      expect(collision.ok).toBe(false);
      expect(collision.hard).toEqual(expect.arrayContaining([expect.objectContaining({code:'P_OVERLAP',depthM:expect.any(Number)})]));
      expect(collision.hard[0].depthM).toBeGreaterThan(.04);
      runtime.interactions.move.mockClear();
      runtime.interactions.supports=record=>record.id==='item';
      const repaired=await new RepairEngine(runtime).repair(collision,{silent:true});
      expect(repaired.applied).toMatchObject([{object:'item',action:'separate_overlap'}]);
      expect(runtime.interactions.move).toHaveBeenCalledWith('item',expect.any(Array),{silent:true});
      expect(runtime.validator.run().hard).toEqual([]);
    }finally{physics.dispose();}
  });
  it('uses actual environment geometry at a nonzero height, respects sensors and collision masks',async()=>{
    const {runtime,add,physics}=await open(factory);
    try{
      physics.addEnvironment([box([2,.1,2],[0,-3.1,0])],{id:'lower-floor'});
      add('body',[box([.1,.1,.1])],[0,-2.9,0]);
      add('trigger',[box([.2,.2,.2])],[0,-2.9,0],{sensor:true});
      add('filtered',[box([.2,.2,.2])],[0,-2.9,0],{collision:{groups:['ghost'],collidesWith:[]}});
      expect(runtime.validator.run().physics).toMatchObject({status:'verified',penetrations:[]});
      runtime.interactions.move('body',[0,-2.95,0]);
      const report=runtime.validator.run();
      expect(report.hard).toHaveLength(1);
      expect(report.hard[0]).toMatchObject({code:'P_ENVIRONMENT_OVERLAP',object:'body',environmentId:'lower-floor'});
      expect(report.hard[0].depthM).toBeGreaterThan(.045);
    }finally{physics.dispose();}
  });
});
it('does not verify a scene-query provider that cannot supply optional layout evidence',async()=>{
  const {runtime,add,physics}=await open(createRapierPhysicsSystem);
  try {
    add('item',[box([.1,.1,.1])],[0,0,0]);
    vi.spyOn(physics.backend,'layoutPenetrationEvidence').mockReturnValue(null);
    const report=runtime.validator.run();
    expect(report.physics).toMatchObject({status:'not-verified',penetrations:[],
      unknown:[{object:'item',reason:'COLLIDER_EVIDENCE_UNAVAILABLE'}]});
    expect(evaluateWorldAcceptance(runtime,compileWorldAcceptance([{id:'layout',kind:'world-valid'}])).checks[0])
      .toMatchObject({verified:false,reason:'PHYSICAL_LAYOUT_NOT_VERIFIED'});
  } finally { physics.dispose(); }
});
it('labels unsupported concave pair as unknown, not physically verified',async()=>{
  const {runtime,add,physics}=await open(createRapierPhysicsSystem);
  try{
    const mesh={shape:'trimesh',vertices:[-1,0,-1,1,0,-1,0,0,1],indices:[0,1,2]};
    add('a',[mesh],[0,0,0]);add('b',[mesh],[0,0,0]);
    const report=runtime.validator.run();
    expect(report.ok).toBe(true);
    expect(report.physics.status).toBe('not-verified');
    expect(evaluateWorldAcceptance(runtime,compileWorldAcceptance([{id:'layout',kind:'world-valid'}])).checks[0]).toMatchObject({verified:false,reason:'PHYSICAL_LAYOUT_NOT_VERIFIED'});
  }finally{physics.dispose();}
});
