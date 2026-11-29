import {it,expect} from 'vitest';
import {RecastNavigationBackend} from '../../modules/navigation/RecastNavigationBackend.js';
import {RapierPhysicsBackend} from '../../modules/physics/RapierPhysicsBackend.js';

it('shares Recast library initialization but not mutable navigation state',async()=>{
  const a=new RecastNavigationBackend(),b=new RecastNavigationBackend();
  const [first,second]=await Promise.all([a.loadLibrary(),b.loadLibrary()]);
  expect(first).toBe(second);
  expect(a.obstacles).not.toBe(b.obstacles);
  expect(a.query).toBeNull();
  expect(b.query).toBeNull();
});

it('initializes Rapier concurrently while each backend owns a separate physics world',async()=>{
  const a=new RapierPhysicsBackend(),b=new RapierPhysicsBackend();
  await Promise.all([a.init(),b.init()]);
  const first=a.createWorld(),second=b.createWorld();
  try{
    expect(first).not.toBe(second);
    a.createBody(first,{type:'dynamic',position:[1,2,3]});
    expect(first.bodies.len()).toBe(1);
    expect(second.bodies.len()).toBe(0);
  }finally{a.dispose(first);b.dispose(second);}
});
