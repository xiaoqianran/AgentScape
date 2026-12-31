import {it,expect} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {assetManifests} from '../../modules/asset/registry/manifests/index.js';
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';
import {createDistrictProject} from '../../apps/life/district.js';

it('loads the district lamp without registering unrequested assets and restores its exact identity',async()=>{
 const scene=await openScene({project:createDistrictProject()});
 try {
   expect(scene.inspectPhysics({id:'shop_lamp'})).toMatchObject({bodyType:'dynamic'});
   const bundle=(await scene.save()).value;
   const reopened=await openScenePackage(bundle);
   try {expect(reopened.inspectPhysics({id:'shop_lamp'}).position).toEqual(scene.inspectPhysics({id:'shop_lamp'}).position);}
   finally{reopened.close();}
   const {life_cushion,life_satchel,...prior}=assetManifests;
   bundle.lock.builtins=await assetDigest(new TextEncoder().encode(canonicalAssetJson(prior)));
   const older=await openScenePackage(bundle);
   older.close();
   const {grand_piano,desk_lamp,...previous}=prior;
   bundle.lock.builtins=await assetDigest(new TextEncoder().encode(canonicalAssetJson(previous)));
   await expect(openScenePackage(bundle)).rejects.toThrow('PROJECT_INTEGRITY_MISMATCH');
 }finally{scene.close();}
},30000);

it('keeps locked archives made before the append-only lamp asset readable',async()=>{
 const project=createDistrictProject();
 project.objects=project.objects.filter(item=>!['shop_lamp','music_hall_piano'].includes(item.id));
 const scene=await openScene({project});
 try{
   const bundle=(await scene.save()).value;
   const {life_cushion,life_satchel,grand_piano,desk_lamp,...previous}=assetManifests;
   bundle.lock.builtins=await assetDigest(new TextEncoder().encode(canonicalAssetJson(previous)));
   const reopened=await openScenePackage(bundle);
   try {expect(reopened.observe({limit:50}).objects.some(x=>x.id==='life_player')).toBe(true);}
   finally{reopened.close();}
 }finally{scene.close();}
},30000);

it('migrates a three-place world without resetting inventory or moving the lamp, idempotently',async()=>{
 const {lifeEconomyCodec,initializeLifeEconomy,createLifeEconomy}=await import('../../apps/life/domain/economy/LifeEconomy.js');
 const {actorId,upgradeDistrict,newFixtures}=await import('../../apps/life/district.js');
 const {pumpScene}=await import('../helpers/pumpScene.js');
 const project=createDistrictProject();
 const fixtureIds=newFixtures().map(item=>item.id);
 project.objects=project.objects.filter(item=>!fixtureIds.includes(item.id));
 const scene=await openScene({project,extensionCodecs:[lifeEconomyCodec]});
 let reopened;
 try {
   await scene.commerce({operation:'setup',inventory:[{ownerId:'cafe_station',itemId:'coffee_beans',quantity:2,capacity:3}],
     recipes:[{productId:'coffee',stationId:'cafe_station',assetId:'cup',inputs:[{itemId:'coffee_beans',quantity:1}],durationTicks:0,outputOffset:[0,1.12,.35]}]},{requestId:'legacy-stock'});
   await initializeLifeEconomy(scene,{actorId,openingBalance:17,wages:[{productId:'coffee',amount:12}],
     stock:[{sku:'desk-lamp',entityId:'shop_lamp',price:8,shopSupportId:'shop_counter'}]});
   for(let i=0;i<60;i++)scene.step();
   const economy=createLifeEconomy(scene,{actorId});
   await economy.buy({sku:'desk-lamp',requestId:'legacy-purchase'});
   for(const input of [{action:'pickup',target:'shop_lamp'},{action:'place',target:'home_desk',surfaceId:'top'}]){
     const job=await pumpScene(scene,scene.waitJob(scene.interact({actor:actorId,...input}).id),{maxSteps:9000});
     expect(job.result?.verification?.status,JSON.stringify(job.result)).toBe('verified');
   }
   expect(scene.verify([{id:'legacy-lamp',kind:'relation-exists',subject:'shop_lamp',predicate:'ON',object:'home_desk'}]).verification.status).toBe('verified');
   const previousWallet=await economy.status();
   const legacy=(await scene.save()).value;
   reopened=await openScenePackage(legacy,{extensionCodecs:[lifeEconomyCodec]});
   const lamp=reopened.inspectPhysics({id:'shop_lamp'}).position;
   const oldCount=reopened.observe({limit:50}).total;
   await upgradeDistrict(reopened);await upgradeDistrict(reopened);
   expect(reopened.observe({limit:50}).total).toBe(oldCount+fixtureIds.length);
   expect(reopened.inspectPhysics({id:'shop_lamp'}).position).toEqual(lamp);
   const life=createLifeEconomy(reopened,{actorId});
   expect(await life.status()).toEqual(previousWallet);
   expect(previousWallet.balance).toBe(9);
   expect(previousWallet.receipts).toHaveLength(1);
   expect((await reopened.commerce({operation:'status'})).value.inventory[0].quantity).toBe(2);
   const saved=(await reopened.save()).value;
   const restored=await openScenePackage(saved,{extensionCodecs:[lifeEconomyCodec]});
   try {
     expect(restored.observe({limit:50}).objects.map(x=>x.id)).toEqual(expect.arrayContaining(fixtureIds));
     expect(await createLifeEconomy(restored,{actorId}).status()).toEqual(previousWallet);
     expect(restored.verify([{id:'legacy-lamp',kind:'relation-exists',subject:'shop_lamp',predicate:'ON',object:'home_desk'}]).verification.status).toBe('verified');
   }finally {restored.close();}
 }finally{reopened?.close();scene.close();}
},60000);

it('walks all five locations and crosses the entire district in one physics world',async()=>{
 const {destinations,actorId}=await import('../../apps/life/district.js');
 const {pumpScene}=await import('../helpers/pumpScene.js');
 const scene=await openScene({project:createDistrictProject()});
 try {
   for(const [id,,position] of [...destinations,destinations[0]]){
     const job=await pumpScene(scene,scene.waitJob(scene.interact({actor:actorId,action:'navigate',position}).id),{maxSteps:9000});
     expect(job.result?.verification?.status,id+':'+JSON.stringify(job.result)).toBe('verified');
     const actual=scene.inspectPhysics({id:actorId}).position;
     expect(Math.hypot(actual[0]-position[0],actual[2]-position[2])).toBeLessThan(.3);
   }
 }finally{scene.close();}
},60000);

it('walks the full district after a verified cafe order, lamp installation and real save/reopen',async()=>{
 const {actorId,destinations}=await import('../../apps/life/district.js');
 const {lifeEconomyCodec,createLifeEconomy}=await import('../../apps/life/domain/economy/LifeEconomy.js');
 const {initializeLifeCafe,fulfillLifeCoffee,readLifeCafe}=await import('../../apps/life/domain/economy/LifeCafe.js');
 const {buyLifeLamp,placeLifeLamp}=await import('../../apps/life/domain/economy/LifeShop.js');
 const {pumpScene}=await import('../helpers/pumpScene.js');
 const codecs=[lifeEconomyCodec];
 let scene=await openScene({project:createDistrictProject(),extensionCodecs:codecs});
 const physical=async input=>{
   const job=await pumpScene(scene,scene.waitJob(scene.interact({actor:actorId,...input}).id),{maxSteps:9000});
   expect(job,JSON.stringify(job.result)).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
 };
 const navigate=async id=>{
   const [, , position]=destinations.find(entry=>entry[0]===id);
   await physical({action:'navigate',position});
   const actual=scene.inspectPhysics({id:actorId}).position;
   expect(Math.hypot(actual[0]-position[0],actual[2]-position[2]),id).toBeLessThan(.3);
 };
 try{
   await initializeLifeCafe(scene);
   for(let i=0;i<60;i++)scene.step();
   const economy=createLifeEconomy(scene,{actorId});
   await navigate('cafe');
   await fulfillLifeCoffee(scene,economy,physical);
   await navigate('shop');
   await buyLifeLamp(scene,economy,physical,'district-lamp-purchase');
   await placeLifeLamp(scene,economy,physical);
   const expected=await readLifeCafe(scene,economy);
   expect(expected).toMatchObject({balance:4,stock:2,orderStatus:'completed',supported:true,
     receipts:[{kind:'wage',amount:12},{kind:'purchase',amount:8}],lamp:{ownerId:actorId,installed:true,onCounter:false}});
   const lamp=scene.inspectPhysics({id:'shop_lamp'}).position;
   const player=scene.inspectPhysics({id:actorId}).position;
   const bundle=(await scene.save()).value;
   scene.close();
   scene=await openScenePackage(bundle,{extensionCodecs:codecs});
   const restored=createLifeEconomy(scene,{actorId});
   expect(await readLifeCafe(scene,restored)).toEqual(expected);
   expect(scene.inspectPhysics({id:'shop_lamp'}).position).toEqual(lamp);
   expect(scene.inspectPhysics({id:actorId}).position).toEqual(player);
   for(const id of ['music_hall','home','cafe','shop','creation_studio','music_hall']){
     await navigate(id);
     expect(await readLifeCafe(scene,restored)).toEqual(expected);
   }
   const lampAfter=scene.inspectPhysics({id:'shop_lamp'}).position;
   expect(Math.hypot(...lampAfter.map((value,i)=>value-lamp[i]))).toBeLessThan(.01);
   expect(scene.verify([{id:'installed-lamp',kind:'relation-exists',subject:'shop_lamp',predicate:'ON',object:'home_desk'}]).verification.status).toBe('verified');
 }finally{scene.close();}
},60000);
