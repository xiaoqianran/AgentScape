import { expect,it } from 'vitest';
import { resolveEnvironment } from '../../modules/world/content/environments.js';
import { PhysicsSystem } from '../../modules/world/runtime/systems/PhysicsSystem.js';
import { RapierPhysicsBackend } from '../../modules/physics/RapierPhysicsBackend.js';
import { WorldAffordances } from '../../modules/world/runtime/affordance/WorldAffordances.js';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';
import { createRecastNavigationSystem } from '../helpers/createRecastNavigationSystem.js';
import { HUMAN_QUERY_MANIFEST } from '../../apps/studio/ui/HumanViewController.js';

it('connects every harbour control to the landing without walking on water',async()=>{
  const create=await resolveEnvironment('tide-harbor').load();
  const environment=create();
  const physics=new PhysicsSystem({backend:new RapierPhysicsBackend()});
  const store=new ObjectStore();
  store.add('agent',{manifest:{type:'agent'}});
  const nav=createRecastNavigationSystem({store,environmentRoots:[environment.navigationRoot],...environment.navigation});
  await physics.init();
  try {
    physics.addEnvironment(environment.colliders,{id:environment.id});
    const api=new WorldAffordances({store,environment,physics});
    const start=environment.humanSpawn.position;
    const stops={wheel:[-8.86,0,2.68],winch:[.56,0,6.15],canopy:[8,0,2.25],beacon:[.81,0,-3.78],lamps:[3,0,3.44]};
    const clear=([x,y,z])=>physics.checkManifestPose(HUMAN_QUERY_MANIFEST,[x,y+.02,z]).clear;
    expect(clear(start)).toBe(true);
    expect(clear([0,0,-6.45])).toBe(false);
    expect(physics.raycast([3,1,0],[3,-3,0])).toBeFalsy();
    // Follow the outer loop in both directions, including the narrow
    // passages beside the market and the mill. No unsupported shortcuts.
    for(const side of [-1,1]){
      let [x,,z]=start;
      for(const [tx,tz] of [[0,3],[5.5*side,3],[5.5*side,-3.9],[0,-3.9],[0,3]]){
        const count=Math.ceil(Math.hypot(tx-x,tz-z)/.12);
        for(let i=1;i<=count;i++){
          const px=x+(tx-x)*i/count,pz=z+(tz-z)*i/count;
          expect(clear([px,0,pz]),'clear at '+[px,pz]).toBe(true);
          expect(physics.raycast([px,.32,pz],[px,-.3,pz])?.point[1]).toBeCloseTo(0,3);
        }
        x=tx; z=tz;
      }
    }
    for (const [key,p] of Object.entries(stops)){
      const entry=api.get('harbor:'+key);
      expect(clear(p),key).toBe(true);
      expect((await nav.findPath(start,p)).reachable,key).toBe(true);
      expect(api.access(entry,'agent',p),key).toMatchObject({available:true});
    }
  }finally{nav.dispose();physics.dispose();environment.dispose();}
},30000);

it('moves the creel, stops the wheel and restores all five switches',async()=>{
  const world=(await resolveEnvironment('tide-harbor').load())();
  try {
    const api=new WorldAffordances({environment:world});
    const saved=world.snapshot();
    const net=world.root.getObjectByName('提网鱼篓');
    const wheel=world.root.getObjectByName('海潮水轮');
    world.step(.2);
    const angle=wheel.rotation.z;
    expect(angle).toBeLessThan(0);
    for(const item of world.affordances){
      const action=item.read().on?'turn_off':'turn_on';
      expect(await api.execute({targetId:item.id,action},{editor:true})).toMatchObject({verified:true});
    }
    world.step(3);
    expect(net.position.y).toBeGreaterThan(.6);
    expect(wheel.rotation.z).toBe(angle);
    expect(world.restore(saved)).toBe(true);
    world.step(3);
    expect(net.position.y).toBeLessThan(-1);
    expect(world.snapshot()).toEqual(saved);
  }finally{world.dispose();}
});
