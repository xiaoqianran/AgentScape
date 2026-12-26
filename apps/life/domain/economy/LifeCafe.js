import {actorId,orderId} from '../../district.js';
import {initializeLifeEconomy} from './LifeEconomy.js';
import {readLifeLamp} from './LifeShop.js';
const fail=code=>{throw Object.assign(Error(code),{code});};
const commerce=async(scene,request)=>(await scene.commerce(request,{requestId:crypto.randomUUID()})).value;
export const coffeeWage=12;
export async function initializeLifeCafe(scene){
  const state=await commerce(scene,{operation:'status'});
  if(state.orders?.length||state.inventory?.length||state.recipes?.length)fail('LIFE_CAFE_INCOMPATIBLE_CHECKPOINT');
  await commerce(scene,{operation:'setup',inventory:[{ownerId:'cafe_station',itemId:'coffee_beans',quantity:3,capacity:3}],
    recipes:[{productId:'coffee',stationId:'cafe_station',assetId:'cup',inputs:[{itemId:'coffee_beans',quantity:1}],durationTicks:0,outputOffset:[0,1.12,.35]}]});
  await commerce(scene,{operation:'create',orderId,customerId:'cafe_guest',destinationId:'cafe_guest_table',productId:'coffee'});
  await initializeLifeEconomy(scene,{actorId,openingBalance:0,wages:[{productId:'coffee',amount:coffeeWage}],
    stock:[{sku:'desk-lamp',entityId:'shop_lamp',price:8,shopSupportId:'shop_counter'}]});
}
export const deliveryTables=['cafe_table_a','cafe_table_b'];
export async function ensureDeliveryTables(scene){
  const ids=new Set(scene.snapshot().objects.map(o=>o.id));
  for(const [i,id] of deliveryTables.entries()){
    if(ids.has(id))continue;
    const result=await scene.addModel({id,asset:'builtin://table',position:[i?1.55:-1.55,0,4.5],level:'physical'});
    if(result.status!=='succeeded')fail('LIFE_CAFE_TABLE_UNAVAILABLE');
  }
}
const support=(scene,objectId,target='cafe_guest_table')=>Boolean(objectId)&&scene.verify([{id:'coffee-delivered',kind:'relation-exists',subject:objectId,predicate:'ON',object:target}]).verification.status==='verified';
// Check the settlement against the authoritative orders on reopen, even when AI is disabled.
export async function verifyResidentPay(scene,wallet){
  const {orders}=await commerce(scene,{operation:'status'});
  const wages=wallet.receipts.filter(r=>r.kind==='wage');
  const completed=orders.filter(o=>o.actorId===wallet.actorId&&o.status==='completed');
  if(completed.length!==wages.length||wages.some((r,i)=>!completed.some(o=>
    o.orderId===r.orderId&&o.productId===r.productId&&o.destinationId===deliveryTables[i]&&
    support(scene,o.objectId,o.destinationId))))fail('LIFE_CAFE_BAD_CHECKPOINT');
}
export async function readLifeCafe(scene,economy){
  const state=await commerce(scene,{operation:'status'}),order=state.orders?.find(o=>o.orderId===orderId);
  if(!order)fail('LIFE_CAFE_ORDER_MISSING');
  const wallet=economy.status(),stock=state.inventory?.find(i=>i.ownerId==='cafe_station'&&i.itemId==='coffee_beans')?.available;
  if(!Number.isSafeInteger(stock))fail('LIFE_CAFE_STOCK_MISSING');
  const supported=support(scene,order.objectId);
  if(order.status==='completed'&&!supported)fail('LIFE_CAFE_DELIVERY_UNVERIFIED');
  return {balance:wallet.balance,orderStatus:order.status,orderId,objectId:order.objectId??null,stock,receipts:wallet.receipts,supported,lamp:readLifeLamp(scene,wallet)};
}
export async function fulfillLifeCoffee(scene,economy,physical,jobId=orderId){
  const initial=await readLifeCafe(scene,economy);
  const worker=economy.status().actorId;
  let target='cafe_guest_table';
  if(jobId===orderId){
    if(worker!==actorId||initial.orderStatus!=='pending'||initial.receipts.length)fail('LIFE_CAFE_REVIEW_REQUIRED');
  }else{
    if(worker===actorId||initial.stock<=(initial.orderStatus==='pending'?1:0))fail('LIFE_CAFE_NO_JOB');
    target=deliveryTables[initial.receipts.filter(r=>r.kind==='wage').length];
    if(!target)fail('LIFE_CAFE_NO_JOB');
    await commerce(scene,{operation:'create',orderId:jobId,customerId:'cafe_guest',destinationId:target,productId:'coffee'});
  }
  const act=(operation,extra={})=>commerce(scene,{operation,actorId:worker,orderId:jobId,...extra});
  await physical({action:'navigate',position:[-1.6,0,-.65]});
  for(const op of ['claim','reserve','start'])await act(op);
  const collected=await act('collect');
  const objectId=(collected.objectId??(await commerce(scene,{operation:'status'})).orders.find(o=>o.orderId===jobId)?.objectId);
  if(!objectId)fail('LIFE_CAFE_CUP_MISSING');
  await physical({action:'pickup',target:objectId});
  await act('pickup',{objectId});
  await physical({action:'place',target,surfaceId:'top'});
  const delivered=await act('deliver',{objectId});
  if(delivered.status!=='completed'||!support(scene,objectId,target))fail('LIFE_CAFE_DELIVERY_UNVERIFIED');
  const wage=await economy.claimWage({orderId:jobId});
  return {orderId:jobId,objectId,wage};
}
