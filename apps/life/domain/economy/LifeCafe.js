import {actorId,orderId} from '../../district.js';
import {cafeStationPoint,defaultWorkBinding,cafeSupply} from '../../districtActivities.js';
import {projectInteractionPoint} from '../../../../modules/world/runtime/ObjectTransform.js';
import {initializeLifeEconomy,lifeEconomyCodec} from './LifeEconomy.js';
import {readLifeLamp} from './LifeShop.js';
import * as z from 'zod/v4';
import {sceneAgentModelSchema} from '../../../../application/scene/SceneContracts.js';
import {sceneObjectIdSchema as id,sceneVector3Schema} from '../../../../application/scene/SceneProject.js';

import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {commerceSnapshot,restoreCommerce} from '../../../../modules/commerce/CommerceSystem.js';

const fail=code=>{throw Object.assign(Error(code),{code});};
async function commerce(scene,request){
  const run=async input=>(await scene.commerce(input,{requestId:crypto.randomUUID()})).value;
  const state=await run(request);
  if(request.operation==='status'&&state.orders){
    while(state.orders.length<state.total){
      const page=await run({...request,offset:state.orders.length});
      if(!page.orders.length)fail('LIFE_CAFE_MISSING_PAGE');
      state.orders.push(...page.orders);
    }
  }
  return state;
}
const units=z.int().positive().max(1000000),unique=list=>new Set(list).size===list.length;
const binding=z.strictObject({
  schemaVersion:z.literal(1),stationId:id,pointId:id,customerId:id,deliveryIds:z.array(id).min(1).max(8),
  recipe:z.strictObject({productId:id,assetId:id,durationTicks:z.literal(0),
    inputs:z.array(z.strictObject({itemId:id,quantity:units})).min(1).max(8),
    outputOffset:z.tuple([z.number().finite().min(-3).max(3),z.number().finite().min(-3).max(3),z.number().finite().min(-3).max(3)])}),
  stock:z.array(z.strictObject({itemId:id,quantity:units,capacity:units})).min(1).max(8),
  wage:units,orderPrefix:id,exitPosition:sceneVector3Schema.optional()
}).refine(b=>unique(b.deliveryIds)&&unique(b.stock.map(i=>i.itemId))&&unique(b.recipe.inputs.map(i=>i.itemId))&&
  b.stock.every(s=>s.quantity<=s.capacity)&&b.stock.length===b.recipe.inputs.length&&
  b.recipe.inputs.every(i=>b.stock.some(s=>s.itemId===i.itemId&&s.quantity>=i.quantity))&&
  !b.deliveryIds.includes(b.stationId),'Invalid work binding');
const custom=z.strictObject({binding,objects:z.array(sceneAgentModelSchema).min(1).max(8),
  authorize:z.custom(value=>typeof value==='function')}).refine(c=>{
  const b=c.binding;
  return b.recipe.productId!==defaultWorkBinding.recipe.productId&&b.stationId!==defaultWorkBinding.stationId&&
    b.orderPrefix!==defaultWorkBinding.orderPrefix&&unique(c.objects.map(o=>o.id))&&
    c.objects.some(o=>o.id===b.stationId&&o.interactionPoints?.some(p=>p.id===b.pointId))&&
    b.deliveryIds.every(id=>c.objects.some(o=>o.id===id));
},'A custom workplace requires independent products, fixtures and authored approach points');

// Only available to the trusted Life host. World content cannot install or grant
// execution rights. The caller-provided grant is never persisted in a save.
export function resolveWorkContent(content){
  if(content===undefined)return {binding:defaultWorkBinding,objects:[],authorize:()=>true};
  return custom.parse(content);
}

export const coffeeWage=defaultWorkBinding.wage;
export const deliveryTables=defaultWorkBinding.deliveryIds;
const recipeOf=b=>({...b.recipe,stationId:b.stationId});
const sameRecipe=(a,b)=>a&&a.stationId===b.stationId&&a.assetId===b.assetId&&a.productId===b.productId&&
  a.durationTicks===b.durationTicks&&JSON.stringify(a.inputs)===JSON.stringify(b.inputs)&&JSON.stringify(a.outputOffset)===JSON.stringify(b.outputOffset);
const isDefault=b=>b===defaultWorkBinding;
const workIdMatches=(id,actor,b)=>{
  const prefix=b.orderPrefix+'_'+actor+'_';
  return typeof id==='string'&&id.startsWith(prefix)&&/^(0|[1-9]\d*)$/.test(id.slice(prefix.length))&&Number.isSafeInteger(Number(id.slice(prefix.length)));
};
const definitions=b=>isDefault(b)?[defaultWorkBinding]:[defaultWorkBinding,b];
const wageOf=b=>({productId:b.recipe.productId,amount:b.wage});
export async function initializeLifeCafe(scene,work=defaultWorkBinding){
  const state=await commerce(scene,{operation:'status'});
  if(state.orders?.length||state.inventory?.length||state.recipes?.length)fail('LIFE_CAFE_INCOMPATIBLE_CHECKPOINT');
  const configs=definitions(work);
  await commerce(scene,{operation:'setup',
    inventory:configs.flatMap(b=>b.stock.map(s=>({...s,ownerId:b.stationId}))),recipes:configs.map(recipeOf)});
  await commerce(scene,{operation:'create',orderId,customerId:defaultWorkBinding.customerId,destinationId:'cafe_guest_table',productId:defaultWorkBinding.recipe.productId});
  await initializeLifeEconomy(scene,{actorId,openingBalance:0,wages:configs.map(wageOf),
    stock:[{sku:'desk-lamp',entityId:'shop_lamp',price:8,shopSupportId:'shop_counter'}]});
}
export async function ensureDeliveryTables(scene,work=defaultWorkBinding){
  if(!isDefault(work))return; // Alternate work supplies its own delivery fixtures.
  const ids=new Set(scene.snapshot().objects.map(o=>o.id));
  for(const [i,id] of deliveryTables.entries()){
    if(ids.has(id))continue;
    const result=await scene.addModel({id,asset:'builtin://table',position:[i?1.55:-1.55,0,4.5],level:'physical'});
    if(result.status!=='succeeded')fail('LIFE_CAFE_TABLE_UNAVAILABLE');
  }
}
const support=(scene,objectId,target='cafe_guest_table')=>Boolean(objectId)&&scene.verify([{id:'work-delivered',kind:'relation-exists',subject:objectId,predicate:'ON',object:target}]).verification.status==='verified';
function assertWorkDefinition(scene,state,work){
  const configs=definitions(work),wages=scene.extensionState.get(lifeEconomyCodec.id)?.definition.wages;
  if(state.recipes?.length!==configs.length||wages?.length!==configs.length||
    configs.some(b=>!sameRecipe(state.recipes.find(r=>r.productId===b.recipe.productId),recipeOf(b))||
      !wages.some(w=>w.productId===b.recipe.productId&&w.amount===b.wage)||
      b.stock.some(s=>!state.inventory?.some(i=>i.ownerId===b.stationId&&i.itemId===s.itemId&&i.capacity===s.capacity))||
      !scene.actors().agents.some(a=>a.id===b.customerId)))fail('LIFE_WORK_BINDING_MISMATCH');
}
// One-time trusted host upgrade. Confirm legacy deliveries before retiring
// the requirement that every historical cup must still stand on its table.
const ledger=scene=>scene.extensionState.get(lifeEconomyCodec.id);
const saveLedger=(scene,value)=>scene.extensionState.set(lifeEconomyCodec.id,value,{required:true,expectedRevision:scene.getRevision()});
const ticket=({orderId,objectId,destinationId,actorId})=>({orderId,objectId,destinationId,actorId});
const matches=(row,o)=>row&&Object.entries(ticket(o)).every(([k,v])=>row[k]===v);
const ingredient=defaultWorkBinding.stock[0];
const reserveSize=ingredient.capacity*cafeSupply.batches;
export async function openCafeService(scene){
  const value=ledger(scene),world=managedHostWorld(scene),state=commerceSnapshot(world);
  const completed=state.orders.filter(o=>o.status==='completed'&&o.productId===defaultWorkBinding.recipe.productId);
  const service=value.state.service;
  const reserve=state.inventory.find(i=>i.ownerId===cafeSupply.ownerId&&i.itemId===ingredient.itemId);
  if(service){
    const payments=value.state.receipts.filter(r=>r.kind==='wage'&&r.productId===defaultWorkBinding.recipe.productId);
    if(payments.length!==completed.length||payments.some(r=>!completed.some(o=>o.orderId===r.orderId&&o.actorId===r.actorId))||
      !reserve||reserve.capacity!==reserveSize||service.served.length!==completed.length||
      new Set(service.served.map(s=>s.orderId)).size!==completed.length||
      new Set(service.shipments.map(s=>s.transferId)).size!==service.shipments.length||
      service.shipments.some(s=>!state.transfers.includes(s.transferId))||
      service.shipments.reduce((n,s)=>n+s.quantity,reserve.quantity)!==reserveSize||
      completed.some(o=>!matches(service.served.find(s=>s.orderId===o.orderId),o)))fail('LIFE_CAFE_BAD_CHECKPOINT');
    return false;
  }
  if(reserve||completed.some(o=>!support(scene,o.objectId,o.destinationId)))fail('LIFE_CAFE_BAD_CHECKPOINT');
  state.inventory.push({ownerId:cafeSupply.ownerId,itemId:ingredient.itemId,quantity:reserveSize,capacity:reserveSize});
  restoreCommerce(world,state);
  value.state.service={served:completed.map(ticket),shipments:[]};
  await saveLedger(scene,value);
  return true;
}
function delivered(scene,o){
  const service=ledger(scene).state.service;
  return service&&o.productId===defaultWorkBinding.recipe.productId?
    matches(service.served.find(s=>s.orderId===o.orderId),o):support(scene,o.objectId,o.destinationId);
}
function freeTable(scene,work){
  const snapshot=scene.snapshot();
  return work.deliveryIds.find(table=>!snapshot.relations.some(r=>r.predicate==='ON'&&r.object===table));
}
function supplyView(scene,state){
  const service=ledger(scene).state.service;
  if(!service)return {};
  const reserve=state.inventory.find(i=>i.ownerId===cafeSupply.ownerId&&i.itemId===ingredient.itemId).available;
  const active=service.served.filter(row=>!row.clearedBy&&support(scene,row.objectId,row.destinationId));
  active.sort((a,b)=>Number(b.actorId===actorId)-Number(a.actorId===actorId));
  const playerTable=state.orders.find(o=>o.orderId===orderId)?.destinationId;
  const canServe=state.orders.some(o=>o.orderId===orderId&&o.status==='completed')&&
    !scene.snapshot().relations.some(r=>r.predicate==='ON'&&r.object===playerTable)&&available(state,defaultWorkBinding);
  return {canServe,reserve,capacity:ingredient.capacity,served:service.served.length,cleared:service.served.filter(s=>s.clearedBy).length,
    lastDelivery:service.served.at(-1),lastShipment:service.shipments.at(-1),shipments:service.shipments.length,
    clearable:active[0]?.orderId??null};
}
// Guests consume only a settled delivery. The commerce order and wage stay immutable.
async function clearCup(scene,by,order){
  const value=ledger(scene),row=value.state.service.served.find(s=>s.orderId===order);
  if(!row||row.clearedBy||!support(scene,row.objectId,row.destinationId))fail('LIFE_CAFE_NO_CUP');
  const result=await scene.remove({id:row.objectId});
  if(result.status!=='succeeded')fail('LIFE_CAFE_CLEAR_FAILED');
  row.clearedBy=by;
  await saveLedger(scene,value);
}
async function replenish(scene,by,physical,transferId){
  const work=defaultWorkBinding,state=await commerce(scene,{operation:'status'});
  const station=state.inventory.find(i=>i.ownerId===work.stationId&&i.itemId===ingredient.itemId);
  const quantity=Math.min(station.capacity-station.quantity,supplyView(scene,state).reserve);
  if(!quantity)fail('LIFE_CAFE_NO_SUPPLY');
  await physical({action:'navigate',position:cafeSupply.position});
  await physical({action:'navigate',position:stance(scene,by,work).position});
  await commerce(scene,{operation:'transfer',transferId,quantity,itemId:ingredient.itemId,from:cafeSupply.ownerId,to:work.stationId});
  const value=ledger(scene);
  value.state.service.shipments.push({actorId:by,transferId,quantity});
  await saveLedger(scene,value);
  return quantity;
}
export async function serviceCafe(scene,economy,physical,id,activity){
  const by=economy.status().actorId;
  if(by!==actorId)fail('LIFE_WORK_FORBIDDEN');
  if(activity==='restock')return {quantity:await replenish(scene,by,physical,id)};
  const state=await commerce(scene,{operation:'status'}),order=supplyView(scene,state).clearable;
  if(activity==='serve'){
    const work=defaultWorkBinding,target=state.orders.find(o=>o.orderId===orderId).destinationId;
    if(!supplyView(scene,state).canServe)fail('LIFE_CAFE_NO_JOB');
    const next='guest_'+id;
    await commerce(scene,{operation:'create',orderId:next,customerId:work.customerId,destinationId:target,productId:work.recipe.productId});
    await deliver(scene,economy,physical,work,next,target,()=>true);
    return {order:next};
  }
  if(activity!=='clear')fail('LIFE_WORK_FORBIDDEN');
  await clearCup(scene,by,order);
  return {order};
}

// Check settlement against the committed delivery (legacy content still verifies support),
// independent of the current authorization (revoking work must not erase earned wages).
export async function verifyResidentPay(scene,wallet,work=defaultWorkBinding){
  const state=await commerce(scene,{operation:'status'});assertWorkDefinition(scene,state,work);
  const wages=wallet.receipts.filter(r=>r.kind==='wage');
  const completed=state.orders.filter(o=>o.actorId===wallet.actorId&&o.status==='completed');
  if(completed.length!==wages.length||wages.some((r,i)=>!completed.some(o=>
    o.orderId===r.orderId&&workIdMatches(o.orderId,wallet.actorId,work)&&
    o.productId===r.productId&&r.productId===work.recipe.productId&&r.amount===work.wage&&
    (isDefault(work)?work.deliveryIds.includes(o.destinationId):o.destinationId===work.deliveryIds[i])&&delivered(scene,o))))fail('LIFE_CAFE_BAD_CHECKPOINT');
}
function cafeView(scene,economy,state){
  const order=state.orders?.find(o=>o.orderId===orderId);
  if(!order)fail('LIFE_CAFE_ORDER_MISSING');
  const wallet=economy.status(),stock=state.inventory?.find(i=>i.ownerId==='cafe_station'&&i.itemId==='coffee_beans')?.available;
  if(!Number.isSafeInteger(stock))fail('LIFE_CAFE_STOCK_MISSING');
  const supported=support(scene,order.objectId);
  if(order.status==='completed'&&!delivered(scene,order))fail('LIFE_CAFE_DELIVERY_UNVERIFIED');
  return {...supplyView(scene,state),balance:wallet.balance,orderStatus:order.status,orderId,objectId:order.objectId??null,stock,receipts:wallet.receipts,supported,lamp:readLifeLamp(scene,wallet)};
}
export async function readLifeCafe(scene,economy){
  return cafeView(scene,economy,await commerce(scene,{operation:'status'}));
}
function available(state,work){
  const playerPending=state.orders.some(o=>o.orderId===orderId&&o.status==='pending');
  return work.recipe.inputs.every(i=>{
    const stock=state.inventory.find(s=>s.ownerId===work.stationId&&s.itemId===i.itemId);
    return stock&&stock.available>=i.quantity*(isDefault(work)&&playerPending?2:1);
  });
}
// One status read, one authoritative commerce system; the resident-only status is
// not included in the public player café view.
export async function readLifeCommerce(scene,economy,work){
  const state=await commerce(scene,{operation:'status'});assertWorkDefinition(scene,state,work);
  const cafe=cafeView(scene,economy,state);
  return {cafe,workAvailable:available(state,work)||isDefault(work)&&cafe.reserve>0};
}
export const workAuthorized=(authorize,actor,work)=>authorize({actor,target:work.stationId,productId:work.recipe.productId})===true;
function stance(scene,actor,work){
  const item=scene.inspect(work.stationId,{actor});
  if(item.interactionPoints)return item.interactionPoints.find(p=>p.id===work.pointId)?.world;
  if(!isDefault(work))return null;
  // Old checkpoints predate interactionPoints; project the default local point
  // from the actual solver transform, not an old hard-coded world location.
  const pose=scene.inspectPhysics({id:work.stationId});
  const transform=scene.observe().objects.find(o=>o.id===work.stationId)?.transform;
  return transform?projectInteractionPoint(cafeStationPoint,{...pose,scale:transform.scale}):null;
}
async function deliver(scene,economy,physical,work,jobId,target,authorize){
  const worker=economy.status().actorId;
  const permitted=()=>{if(!workAuthorized(authorize,worker,work))fail('LIFE_WORK_FORBIDDEN');};
  permitted();
  const point=stance(scene,worker,work);if(!point)fail('LIFE_WORK_POINT_UNAVAILABLE');
  await physical({action:'navigate',position:point.position});
  permitted();
  const current=stance(scene,worker,work),actual=scene.inspectPhysics({id:worker}).position;
  if(!current||Math.hypot(actual[0]-current.position[0],actual[2]-current.position[2])>.35||
    Math.abs(actual[1]-current.position[1])>1.25)fail('LIFE_WORK_POINT_UNREACHED');
  const act=(operation,extra={})=>{permitted();return commerce(scene,{operation,actorId:worker,orderId:jobId,...extra});};
  for(const op of ['claim','reserve','start'])await act(op);
  const collected=await act('collect');
  const objectId=(collected.objectId??(await commerce(scene,{operation:'status',orderId:jobId})).orders.find(o=>o.orderId===jobId)?.objectId);
  if(!objectId)fail('LIFE_CAFE_CUP_MISSING');
  // The newly produced asset must physically settle on the configured surface.
  // This is simulation time, not a wall clock sleep.
  for(let i=0;i<30;i++)scene.step();
  if(!support(scene,objectId,work.stationId))fail('LIFE_WORK_OUTPUT_UNSUPPORTED');
  permitted();await physical({action:'pickup',target:objectId});
  await act('pickup',{objectId});
  permitted();await physical({action:'place',target,surfaceId:'top'});
  const delivered=await act('deliver',{objectId});
  if(delivered.status!=='completed'||!support(scene,objectId,target))fail('LIFE_CAFE_DELIVERY_UNVERIFIED');
  permitted();
  if(isDefault(work)){
    const value=ledger(scene);
    if(value.state.service){
      value.state.service.served.push(ticket(delivered));
      await saveLedger(scene,value);
    }
  }
  const wage=await economy.claimWage({orderId:jobId});
  return {orderId:jobId,objectId,wage};
}
export async function fulfillLifeWork(scene,economy,physical,work,jobId,authorize){
  const wallet=economy.status(),worker=wallet.actorId;
  if(worker===actorId||!workAuthorized(authorize,worker,work)||!workIdMatches(jobId,worker,work))fail('LIFE_WORK_FORBIDDEN');
  let state=await commerce(scene,{operation:'status'});assertWorkDefinition(scene,state,work);
  if(isDefault(work)&&!available(state,work)&&!state.orders.some(o=>o.orderId===jobId)){
    await replenish(scene,worker,physical,'supply_'+jobId);
    state=await commerce(scene,{operation:'status'});
  }
  if(!available(state,work)||state.orders.some(o=>o.orderId===jobId)||wallet.receipts.some(r=>r.orderId===jobId))fail('LIFE_CAFE_NO_JOB');
  let target;
  if(isDefault(work)){
    target=freeTable(scene,work);
    if(!target){
      const oldest=ledger(scene).state.service?.served.find(s=>!s.clearedBy&&work.deliveryIds.includes(s.destinationId)&&support(scene,s.objectId,s.destinationId));
      if(oldest)await clearCup(scene,worker,oldest.orderId);
      target=freeTable(scene,work);
    }
  }else target=work.deliveryIds[wallet.receipts.filter(r=>r.kind==='wage').length];
  if(!target)fail('LIFE_CAFE_NO_JOB');
  await commerce(scene,{operation:'create',orderId:jobId,customerId:work.customerId,destinationId:target,productId:work.recipe.productId});
  return deliver(scene,economy,physical,work,jobId,target,authorize);
}
export async function fulfillLifeCoffee(scene,economy,physical,jobId=orderId){
  if(jobId!==orderId)return fulfillLifeWork(scene,economy,physical,defaultWorkBinding,jobId,()=>true);
  const initial=await readLifeCafe(scene,economy),worker=economy.status().actorId;
  if(worker!==actorId||initial.orderStatus!=='pending'||initial.receipts.length)fail('LIFE_CAFE_REVIEW_REQUIRED');
  return deliver(scene,economy,physical,defaultWorkBinding,jobId,'cafe_guest_table',()=>true);
}
