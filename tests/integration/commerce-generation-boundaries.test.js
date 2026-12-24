import {expect,it} from 'vitest';
import {createSession} from '../../application/createSession.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';

it('protects commerce identity and stock reservations across removal and world reset',async()=>{
  const {world,scene}=createSession(null,{environmentFactory:()=>createBlankWorld({id:'commerce-boundary'})});
  try{
    await world.init();
    for(const [id,asset,position] of [
      ['alice','agent',[0,0,0]],['bob','agent',[1,0,1]],
      ['station','table',[0,0,4]],['desk','table',[4,0,0]]
    ])await scene.addModel({id,asset:'builtin://'+asset,position});
    let request=0;
    const call=async(operation,args={})=>(await scene.commerce({operation,...args},{requestId:'r'+(++request)})).value;
    await call('setup',{inventory:[{ownerId:'station',itemId:'milk',quantity:1,capacity:2}],
      recipes:[{productId:'coffee',stationId:'station',assetId:'cup',durationTicks:0,outputOffset:[0,1,0],
        inputs:[{itemId:'milk',quantity:1}]}]});
    for(const [orderId,actorId] of [['a','alice'],['b','bob']]){
      await call('create',{orderId,customerId:'customer',destinationId:'desk',productId:'coffee'});
      await call('claim',{orderId,actorId});
      await call('reserve',{orderId,actorId});
    }
    await call('start',{orderId:'a',actorId:'alice'});
    const revision=scene.getRevision();
    for(const id of ['alice','station','desk'])
      await expect(scene.remove({id})).rejects.toMatchObject({code:'COMMERCE_ENTITY_IN_USE'});
    expect(scene.getRevision()).toBe(revision);
    expect((await call('status')).inventory[0]).toMatchObject({reserved:1,available:0});
    expect(world.store.has('alice')).toBe(true);
    await call('cancel',{orderId:'a',actorId:'alice'});
    await scene.remove({id:'alice'});
    await scene.addModel({id:'alice',asset:'builtin://agent',position:[-4,0,1]});
    await expect(call('collect',{orderId:'a',actorId:'alice'})).rejects.toMatchObject({code:'PRODUCTION_NOT_READY'});
    expect(await call('reserve',{orderId:'b',actorId:'bob'})).toMatchObject({status:'reserved'});
    const saved=world.snapshot();
    await world.clearObjects({silent:true});
    expect(await call('status')).toEqual({configured:false});
    await world.restoreSnapshot(saved);
    expect((await call('status')).inventory[0]).toMatchObject({reserved:1,available:0});
    await call('start',{orderId:'b',actorId:'bob'});
    const {objectId}=await call('collect',{orderId:'b',actorId:'bob'});
    await expect(scene.remove({id:objectId})).rejects.toMatchObject({code:'COMMERCE_ENTITY_IN_USE'});
    expect(()=>world.remove(objectId,{silent:true,replacing:true})).toThrow('COMMERCE_ENTITY_IN_USE');
    expect(world.store.has(objectId)).toBe(true);
  }finally{scene.close();world.dispose();}
},30000);

it('denies generation without authority and excludes asset writes from world batches',async()=>{
  const {world,scene}=createSession(null,{environmentFactory:()=>createBlankWorld({id:'asset-batch-boundary'})});
  try{
    await world.init();
    world.policy.profiles.set('assetOnly',new Set(['asset.write']));
    const attempted=await world.skills.invoke('generateAsset',{prompt:'offline fixture'},{profile:'assetOnly'});
    expect(attempted).toMatchObject({success:false,error:{code:'forbidden'}});
    expect(world.assetModule.getManifest('cup').verification).toBeUndefined();
    for(const [name,args] of [
      ['verifyAssetArticulation',{assetId:'cup'}],
      ['compileAsset',{url:'unused'}],['generateAsset',{prompt:'unused'}]
    ]){
      const response=await world.skills.invoke('executeBatch',{calls:[{name,args}]},{profile:'builder'});
      expect(response).toMatchObject({success:true,result:{committed:false,rolledBack:false,reason:'UNBATCHABLE_SKILL',skill:name}});
    }
    expect(world.assetModule.getManifest('cup').verification).toBeUndefined();
  }finally{scene.close();world.dispose();}
},30000);
