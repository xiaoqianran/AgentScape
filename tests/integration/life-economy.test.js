import {expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {AgentScape} from '../../sdk/engine/src/index.ts';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {pumpScene} from '../helpers/pumpScene.js';
import {enrollLifeAccount,lifeEconomyCodec,initializeLifeEconomy,createLifeEconomy} from '../../apps/life/domain/economy/LifeEconomy.js';

const actorId='life_player',orderId='coffee_today';
const codecs=[lifeEconomyCodec],room='monument-hall';
const assets=()=>createAssetModule({volatile:true,gltfLoader:createHeadlessGLTFLoader(),manifestStore:null,libraryStore:null});
const open=options=>AgentScape.open({environment:room,autoStart:false,extensionCodecs:codecs,assetModule:assets(),...options});
const lamp={schema:'agentscape.asset-recipe',schemaVersion:1,id:'life/shop_lamp',
  parts:[
    {id:'base',position:[0,.03,0],geometry:{type:'cylinder',radius:.16,height:.06}},
    {id:'stem',position:[0,.16,0],geometry:{type:'cylinder',radius:.025,height:.26}},
    {id:'shade',position:[0,.3,0],geometry:{type:'cylinder',radius:.11,height:.1}}
  ],capabilities:{level:'physical',physics:{body:'dynamic',mass:.35,friction:.5,
    colliders:[{shape:'box',halfExtents:[.16,.18,.16],translation:[0,.18,0]}]}}};
const definition={actorId,openingBalance:5,wages:[{productId:'coffee',amount:12}],stock:[
  {sku:'desk-lamp',entityId:'shop_lamp',price:10,shopSupportId:'shop_counter'},
  {sku:'spare-lamp',entityId:'shop_spare',price:3,shopSupportId:'shop_counter'}]};
const economy=scene=>createLifeEconomy(scene,{actorId});
const physical=async(scene,action,target,extra={})=>{
  const result=await pumpScene(scene,scene.waitJob(scene.interact({actor:actorId,action,target,...extra}).id),{maxSteps:7200});
  expect(result,JSON.stringify(result)).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
};
const command=(scene,operation,fields={})=>scene.commerce({operation,...fields},{requestId:randomUUID()});
const hasRelation=(scene,subject,object)=>scene.snapshot().relations.some(r=>r.subject===subject&&r.predicate==='ON'&&r.object===object);

it('pays only a verified coffee delivery, sells a particular real lamp once, and restores receipts and that lamp from a saved world',async()=>{
  installHeadlessAssetIO();
  let scene=await open();
  const dir=await mkdtemp(path.join(tmpdir(),'agentscape-life-'));
  const filename=path.join(dir,'life.json');
  async function restart(){
    await writeFile(filename,JSON.stringify((await scene.save()).value));
    scene.close();
    scene=undefined;
    scene=await open({bundle:await readFile(filename,'utf8')});
  }
  try{
    // A new bounded physical fixture, not an existing cupboard demo.
    const model=(id,asset,position)=>scene.addModel({id,asset,position});
    await model(actorId,'builtin://agent',[0,0,1.7]);
    await model('other_actor','builtin://agent',[-5,0,3]);
    await model('coffee_counter','builtin://table',[-3,0,0]);
    await model('customer_table','builtin://table',[0,0,0]);
    await model('shop_counter','builtin://table',[3,0,0]);
    await model('home_table','builtin://table',[3,0,3]);
    await model('coffee_cup','builtin://cup',[-3,1.1,0]);
    await model('shop_lamp',lamp,[2.5,1.1,.35]);
    await model('shop_spare',lamp,[3.5,1.1,.35]);
    for(let i=0;i<60;i++)scene.step();
    expect(hasRelation(scene,'shop_lamp','shop_counter')).toBe(true);
    expect(hasRelation(scene,'coffee_cup','coffee_counter')).toBe(true);
    await initializeLifeEconomy(scene,definition);
    expect(economy(scene).status()).toMatchObject({balance:5,receipts:[]});
    expect(()=>createLifeEconomy(scene,{actorId:'other_actor'}).status()).toThrow('LIFE_ECONOMY_ACTOR_FORBIDDEN');
    await expect(initializeLifeEconomy(scene,definition)).rejects.toThrow('LIFE_ECONOMY_ALREADY_INITIALIZED');
    await expect(economy(scene).buy({sku:'desk-lamp',requestId:'purchase1'})).rejects.toThrow('LIFE_ECONOMY_INSUFFICIENT_BALANCE');
    await expect(economy(scene).buy({sku:'desk-lamp',requestId:'forged',price:1})).rejects.toThrow();
    await expect(economy(scene).claimWage({orderId,amount:1000})).rejects.toThrow();
    expect(economy(scene).status().balance).toBe(5);
    await command(scene,'setup',{inventory:[{ownerId:'coffee_counter',itemId:'beans',quantity:2,capacity:2}],
      recipes:[{productId:'coffee',stationId:'coffee_counter',assetId:'cup',inputs:[{itemId:'beans',quantity:1}],durationTicks:0}]});
    await command(scene,'create',{orderId,productId:'coffee',customerId:'customer',destinationId:'customer_table'});
    const assigned={orderId,actorId};
    for(const op of ['claim','reserve','start'])await command(scene,op,assigned);
    await command(scene,'collect',{...assigned,objectId:'coffee_cup'});
    await expect(economy(scene).claimWage({orderId})).rejects.toThrow('LIFE_ECONOMY_ORDER_UNVERIFIED');
    await physical(scene,'pickup','coffee_cup');
    await command(scene,'pickup',{...assigned,objectId:'coffee_cup'});
    await expect(command(scene,'deliver',{...assigned,objectId:'coffee_cup'})).rejects.toThrow('PRODUCT_STILL_HELD');
    await physical(scene,'place','home_table',{surfaceId:'top'});
    await expect(command(scene,'deliver',{...assigned,objectId:'coffee_cup'})).rejects.toThrow('WRONG_DESTINATION');
    await expect(economy(scene).claimWage({orderId})).rejects.toThrow('LIFE_ECONOMY_ORDER_UNVERIFIED');
    expect(economy(scene).status().balance).toBe(5);
    await physical(scene,'pickup','coffee_cup');
    await physical(scene,'place','customer_table',{surfaceId:'top'});
    const delivery=await command(scene,'deliver',{...assigned,objectId:'coffee_cup'});
    expect(delivery.value.status).toBe('completed');
    expect(hasRelation(scene,'coffee_cup','customer_table')).toBe(true);

    // Simulate a process exit after verified delivery but before claiming wages.
    await restart();
    expect(economy(scene).status().balance).toBe(5);
    const attempts=await Promise.allSettled([economy(scene).claimWage({orderId}),economy(scene).claimWage({orderId})]);
    const paid=attempts.find(a=>a.status==='fulfilled')?.value;
    expect(paid).toMatchObject({kind:'wage',orderId,amount:12});
    expect(await economy(scene).claimWage({orderId})).toEqual(paid);
    expect(economy(scene).status()).toMatchObject({balance:17,receipts:[paid]});

    // A real item moved away from its counter must not consume credits.
    await scene.setTransform({id:'shop_spare',transform:{position:[5,0,1]}});
    for(let i=0;i<30;i++)scene.step();
    await expect(economy(scene).buy({sku:'spare-lamp',requestId:'wrong-stock'})).rejects.toThrow('LIFE_ECONOMY_STOCK_UNAVAILABLE');
    expect(economy(scene).status().balance).toBe(17);

    const purchase=await economy(scene).buy({sku:'desk-lamp',requestId:'purchase1'});
    expect(purchase).toMatchObject({kind:'purchase',sku:'desk-lamp',entityId:'shop_lamp',amount:10});
    expect(economy(scene).status()).toMatchObject({balance:7,stock:[
      {sku:'desk-lamp',entityId:'shop_lamp',ownerId:actorId},{sku:'spare-lamp',ownerId:null}],receipts:[paid,purchase]});
    expect(await economy(scene).buy({sku:'desk-lamp',requestId:'purchase1'})).toEqual(purchase);
    await expect(economy(scene).buy({sku:'spare-lamp',requestId:'purchase1'})).rejects.toThrow('LIFE_ECONOMY_REQUEST_CONFLICT');
    await expect(economy(scene).buy({sku:'desk-lamp',requestId:'purchase2'})).rejects.toThrow('LIFE_ECONOMY_SOLD_OUT');
    await enrollLifeAccount(scene,'other_actor');
    const other=createLifeEconomy(scene,{actorId:'other_actor'});
    await expect(other.claimWage({orderId})).rejects.toThrow('LIFE_ECONOMY_ORDER_UNVERIFIED');
    await expect(other.buy({sku:'desk-lamp',requestId:'purchase1'})).rejects.toThrow('LIFE_ECONOMY_REQUEST_CONFLICT');
    expect(other.status()).toMatchObject({balance:0,receipts:[]});
    await physical(scene,'pickup','shop_lamp');
    await physical(scene,'place','home_table',{surfaceId:'top'});
    expect(hasRelation(scene,'shop_lamp','home_table')).toBe(true);
    const before=scene.snapshot().objects.find(o=>o.id==='shop_lamp');

    // Fresh Runtime reconstructs the actual asset and receipts, not a mock ledger.
    await restart();
    expect(economy(scene).status()).toMatchObject({balance:7,receipts:[paid,purchase]});
    expect(await economy(scene).claimWage({orderId})).toEqual(paid);
    expect(await economy(scene).buy({sku:'desk-lamp',requestId:'purchase1'})).toEqual(purchase);
    expect(scene.snapshot().objects.filter(o=>o.id==='shop_lamp')).toHaveLength(1);
    expect(scene.snapshot().objects.find(o=>o.id==='shop_lamp').assetId).toBe(before.assetId);
    expect(hasRelation(scene,'shop_lamp','home_table')).toBe(true);
    expect(economy(scene).status().balance).toBe(7);
    const checkFreshProcess=await promisify(execFile)(process.execPath,['--input-type=module','-e',`
      import {readFile} from 'node:fs/promises';
      import {openScenePackage} from './application/scene/ScenePackage.js';
      import {createAssetModule} from './modules/asset/AssetModule.js';
      import {createHeadlessGLTFLoader} from './apps/mcp-server/HeadlessGLTFLoader.js';
      import {installHeadlessAssetIO} from './apps/mcp-server/HeadlessAssetIO.js';
      import {lifeEconomyCodec,createLifeEconomy} from './apps/life/domain/economy/LifeEconomy.js';
      installHeadlessAssetIO();
      const scene=await openScenePackage(await readFile(process.argv[1],'utf8'),{
        extensionCodecs:[lifeEconomyCodec],
        assetModule:createAssetModule({volatile:true,gltfLoader:createHeadlessGLTFLoader(),manifestStore:null,libraryStore:null})
      });
      try{
        const wallet=createLifeEconomy(scene,{actorId:'life_player'});
        const wage=await wallet.claimWage({orderId:'coffee_today'});
        const purchase=await wallet.buy({sku:'desk-lamp',requestId:'purchase1'});
        const lamp=scene.snapshot().objects.find(o=>o.id==='shop_lamp');
        const supported=scene.snapshot().relations.some(r=>r.subject==='shop_lamp'&&r.predicate==='ON'&&r.object==='home_table');
        console.log(JSON.stringify({pid:process.pid,balance:wallet.status().balance,wage,purchase,assetId:lamp.assetId,supported}));
      }finally{scene.close();}
    `,filename],{timeout:30000});
    const restored=JSON.parse(checkFreshProcess.stdout.trim().split(/\\r?\\n/).at(-1));
    expect(restored.pid).not.toBe(process.pid);
    expect(restored).toMatchObject({balance:7,wage:paid,purchase,assetId:before.assetId,supported:true});
  }finally{scene?.close();await rm(dir,{recursive:true,force:true});}
},120000);

it('refuses stale extension writes and inconsistent restored wallet data without changing the world',async()=>{
  installHeadlessAssetIO();
  const scene=await open();
  try{
    await scene.addModel({id:actorId,asset:'builtin://agent',position:[0,0,0]});
    await initializeLifeEconomy(scene,{actorId,openingBalance:5,wages:[],stock:[]});
    const id=lifeEconomyCodec.id,before=scene.extensionState.get(id),revision=scene.getRevision();
    await scene.addModel({id:'new_object',asset:'builtin://cup',position:[2,0,0]});
    await expect(scene.extensionState.set(id,before,{expectedRevision:revision})).rejects.toMatchObject({code:'REVISION_CONFLICT'});
    const current=scene.getRevision(),bad=scene.snapshot();
    bad.extensions[id].state.state.balance=999;
    await expect(scene.restoreSnapshot(bad,{prepared:true})).rejects.toThrow('LIFE_ECONOMY_INVALID_BALANCE');
    expect(scene.getRevision()).toBe(current);
    expect(scene.extensionState.get(id)).toEqual(before);
    expect(scene.snapshot().objects.map(o=>o.id)).toContain('new_object');
  }finally{scene.close();}
},30000);
