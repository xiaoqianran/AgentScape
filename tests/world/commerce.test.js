import {expect,it} from 'vitest';
import {commerceCommandSchema,commerceMutation,commerceSnapshot,commerceStatus,restoreCommerce,validateCommerce} from '../../modules/commerce/CommerceSystem.js';

function fixture() {
  const store=new Map();
  for(const id of ['station','depot','desk','alice','bob']){
    store.set(id,{id,manifest:{type:['alice','bob'].includes(id)?'agent':'prop'},object:{position:{toArray:()=>[0,0,0]}}});
  }
  const hands=new Map(),tables=new Map();
  const world={
    store,simulation:{tick:0},assetModule:{getManifest:()=>({type:'prop'})},
    interactions:{heldByAgent:actor=>hands.get(actor),isHeld:id=>[...hands.values()].includes(id)},
    sceneGraph:{update(){},list:({subject,object})=>tables.get(subject)===object?[{}]:[]},
    async spawn(assetId,{id}){store.set(id,{id,assetId,state:{}});}
  };
  const run=(operation,fields={})=>commerceMutation(world,commerceCommandSchema.parse({operation,...fields}));
  const setup=()=>run('setup',{
    inventory:[
      {ownerId:'station',itemId:'milk',quantity:1,capacity:10},
      {ownerId:'depot',itemId:'milk',quantity:99,capacity:100},
      {ownerId:'station',itemId:'beans',quantity:200,capacity:200}
    ],
    recipes:[{productId:'coffee',stationId:'station',assetId:'cup',durationTicks:5,outputOffset:[0,1,0],
      inputs:[{itemId:'milk',quantity:1},{itemId:'beans',quantity:2}]}]
  });
  const create=orderId=>run('create',{orderId,productId:'coffee',customerId:'customer',destinationId:'desk'});
  return {world,run,setup,create,hands,tables};
}

it('aggregates mixed reservations across products sharing a stock slot',async()=>{
  const {world,setup}=fixture();
  await setup();
  const state=commerceSnapshot(world);
  state.inventory[0].quantity=10;
  state.recipes.push({...state.recipes[0],productId:'milkshake',inputs:[{itemId:'milk',quantity:2}]});
  state.orders=['reserved','producing','reserved','cancelled'].map((status,i)=>({
    orderId:String(i),actorId:'alice',customerId:'bob',destinationId:'desk',status,
    productId:i===2?'milkshake':'coffee',...(status==='producing'?{finishTick:5}:{})
  }));
  restoreCommerce(world,state);
  const {inventory}=commerceStatus(world,{});
  expect(inventory[0]).toMatchObject({reserved:4,available:6});
  expect(inventory[1]).toMatchObject({reserved:0,available:99});
  expect(inventory[2]).toMatchObject({reserved:4,available:196});
});

it('protects the last unit, releases reservations, and rebases a production clock on restore',async()=>{
  const {world,run,setup,create}=fixture();
  await setup();
  const first={orderId:'one',actorId:'alice'},second={orderId:'two',actorId:'bob'};
  await create('one');
  const claims=await Promise.allSettled([run('claim',first),run('claim',{...first,actorId:'bob'})]);
  expect(claims.map(result=>result.status)).toEqual(['fulfilled','rejected']);
  await create('two');
  await run('claim',second);
  await run('reserve',first);
  expect((await run('reserve',second)).status).toBe('waiting');
  await expect(run('transfer',{transferId:'bad',from:'station',to:'depot',itemId:'milk',quantity:1}))
    .rejects.toThrow('INSUFFICIENT_AVAILABLE');
  const invalid=commerceSnapshot(world);
  invalid.inventory[0].quantity=0;
  expect(()=>validateCommerce(invalid)).toThrow('INVALID_INVENTORY');
  await run('cancel',first);
  await run('reserve',second);
  await run('start',second);
  world.simulation.tick=3;
  const saved=commerceSnapshot(world);
  world.simulation.tick=50;
  restoreCommerce(world,saved);
  await expect(run('collect',second)).rejects.toThrow('PRODUCTION_NOT_READY');
  world.simulation.tick=52;
  const spawn=world.spawn;
  world.spawn=async()=>{throw new Error('SPAWN_FAILED');};
  await expect(run('collect',second)).rejects.toThrow('SPAWN_FAILED');
  expect(commerceStatus(world,{}).inventory[0]).toMatchObject({quantity:1,reserved:1});
  world.spawn=spawn;
  await run('collect',second);
  await expect(run('collect',second)).rejects.toThrow('PRODUCTION_NOT_READY');
  expect(commerceStatus(world,{}).inventory[0]).toMatchObject({quantity:0,reserved:0});
  restoreCommerce(world,undefined);
  expect(commerceStatus(world,{})).toEqual({configured:false});
});

it('balances 100 orders, 10 refills and 200 ingredient units with simulated hands and supports',async()=>{
  const {world,run,setup,create,hands,tables}=fixture();
  await setup();
  for(let index=0;index<100;index++){
    const actorId=index%2?'alice':'bob',orderId=String(index);
    const assignment={actorId,orderId};
    await create(orderId);
    await run('claim',assignment);
    if((await run('reserve',assignment)).status==='waiting'){
      await run('transfer',{transferId:orderId,from:'depot',to:'station',itemId:'milk',quantity:Math.min(10,100-index)});
      await run('reserve',assignment);
    }
    await run('start',assignment);
    world.simulation.tick+=5;
    const {objectId}=await run('collect',assignment);
    hands.set(actorId,objectId);
    await run('pickup',{...assignment,objectId});
    hands.clear();
    tables.set(objectId,'depot');
    await expect(run('deliver',{...assignment,objectId})).rejects.toThrow('WRONG_DESTINATION');
    tables.set(objectId,'desk');
    await run('deliver',{...assignment,objectId});
  }
  const report=commerceStatus(world,{status:'completed',offset:50});
  expect(report.total).toBe(100);
  expect(report.orders).toHaveLength(50);
  expect(report.inventory.map(item=>item.quantity)).toEqual([0,0,0]);
  expect(validateCommerce(commerceSnapshot(world)).transfers).toHaveLength(10);
});
