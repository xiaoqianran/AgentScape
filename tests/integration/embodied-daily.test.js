import {it,expect,describe} from 'vitest';
import {Group} from 'three';
import {LocomotionSystem} from '../../modules/world/runtime/systems/LocomotionSystem.js';
import {registerInteractionSkills} from '../../application/skills/packs/interactionSkills.js';
import {WorldAgentSystem} from '../../modules/world/runtime/WorldAgentSystem.js';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {InteractionSystem} from '../../modules/world/runtime/systems/InteractionSystem.js';
import {createRapierPhysicsSystem} from '../helpers/createRapierPhysicsSystem.js';
import {createJoltPhysicsSystem} from '../helpers/createJoltPhysicsSystem.js';

for(const factory of [createRapierPhysicsSystem,createJoltPhysicsSystem])describe(factory.name,()=>{
  async function setup(mass=36){
    const physics=factory(),store=new ObjectStore();
    await physics.init();
    physics.addFloor();
    const agents=new WorldAgentSystem({store,physics});
    const locomotion=new LocomotionSystem({store,physics});
    const host=new InteractionSystem({store,physics,locomotion,agentCoordinator:agents,events:{emit(){}}});
    function add(id,x,y,agent){
      const object=new Group();object.position.set(x,y,0);object.updateMatrixWorld(true);
      const manifest={id,type:agent?'agent':'prop',actions:agent?['navigate']:['pickup','drop'],
        physics:agent?{body:'kinematic',colliders:[{shape:'capsule',halfHeight:.53,radius:.32,translation:[0,.85,0]}]}:
          {body:'dynamic',mass,colliders:mass<25?[{shape:'box',halfExtents:[.55,.36,.32]}]:[
            {shape:'box',halfExtents:[.55,.04,.32]},
            ...[-.47,.47].flatMap(x=>[-.25,.25].map(z=>({shape:'box',halfExtents:[.04,.34,.04],translation:[x,-.38,z]})))
          ]}};
      store.add(id,{id,object,manifest,state:{}});physics.addObject(id,manifest,object);
    }
    add('a',-1,0,true);add('b',1,0,true);add('load',0,mass<25?.36:.72,false);
    const tick=()=>{physics.step(1/60,store);host.update(1/60);};
    for(let i=0;i<30;i++)tick();
    const registry=new Map();
    registerInteractionSkills((name,meta,fn)=>registry.set(name,fn),{interactions:host,queries:{},ready:true});
    const carry=(args={},context={})=>registry.get('carryTogether')({actorId:'a',targetId:'load',dx:0,dz:.65,...args},{context});
    return {carry,physics,agents,host,tick};
  }
  for(const pair of [true,false])it(pair?'moves one shared load':'transfers a light box',async()=>{
    const {carry,physics,agents,tick}=await setup(pair?36:8);
    try{
      const task=carry(pair?{partnerId:'b'}:{});
      let peak=0;
      for(let n=0;n<800;n++){tick();peak=Math.max(peak,physics.getPosition('load')[1]);}
      const result=await task;expect(result,JSON.stringify(result)).toMatchObject({verified:true});
      expect(peak).toBeGreaterThan(pair?.84:.48);
      expect(physics.getPosition('load')[2]).toBeCloseTo(.65,1);
      expect(physics.getPosition('a')[2]).toBeCloseTo(.65,1);
      expect(physics.getPosition('b')[2]).toBeCloseTo(pair?.65:0,1);
      expect(agents.blockingLease('b')).toBeNull();
    }finally{physics.dispose();}
  });
  it('stops on lost partner and a blocked path',async()=>{
    const {carry,physics,agents,tick}=await setup();
    try{
      const job=carry({partnerId:'b'});
      agents.releaseAgent('b');tick();
      expect(await job).toMatchObject({reason:'CONTACT_LOST'});
      physics.addEnvironment([{shape:'box',halfExtents:[2,1,.05],translation:[0,1,.56]}]);
      const blocked=carry({partnerId:'b'});
      for(let i=0;i<800;i++)tick();
      expect(await blocked).toMatchObject({verified:false,reason:expect.stringMatching(/BLOCKED/)});
      expect(physics.getPosition('load')[2]).toBeLessThan(.3);
    }finally{physics.dispose();}
  });
  it('rejects overload and releases both agents on cancellation',async()=>{
    const {carry,physics,agents,host}=await setup();
    try{
      expect(await carry()).toMatchObject({reason:'OVERLOAD'});
      const task=carry({partnerId:'b'});
      expect(agents.blockingLease('b')).toBeTruthy();
      host.cancelPending('CANCELLED');
      expect(await task).toMatchObject({reason:'CANCELLED'});
      for(const id of ['a','b','load'])expect(agents.blockingLease(id)).toBeNull();
      const abort=new AbortController();
      const cancelled=carry({partnerId:'b'},{signal:abort.signal});
      expect(agents.blockingLease('b')).toBeTruthy();
      abort.abort();
      expect(await cancelled).toMatchObject({reason:'CANCELLED'});
      for(const id of ['a','b','load'])expect(agents.blockingLease(id)).toBeNull();
    }finally{physics.dispose();}
  });
});
