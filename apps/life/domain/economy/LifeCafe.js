import {actorId,orderId} from '../../district.js';
import {initializeLifeEconomy} from './LifeEconomy.js';
import {readLifeLamp} from './LifeShop.js';
const fail=code=>{throw Object.assign(Error(code),{code});};
const commerce=async(scene,request)=>(await scene.commerce(request,{requestId:crypto.randomUUID()})).value;
export async function initializeLifeCafe(scene){
  const state=await commerce(scene,{operation:'status'});
  if(state.orders?.length||state.inventory?.length||state.recipes?.length)fail('LIFE_CAFE_INCOMPATIBLE_CHECKPOINT');
  await commerce(scene,{operation:'setup',inventory:[{ownerId:'cafe_station',itemId:'coffee_beans',quantity:3,capacity:3}],
    recipes:[{productId:'coffee',stationId:'cafe_station',assetId:'cup',inputs:[{itemId:'coffee_beans',quantity:1}],durationTicks:0,outputOffset:[0,1.12,.35]}]});
  await commerce(scene,{operation:'create',orderId,customerId:'cafe_guest',destinationId:'cafe_guest_table',productId:'coffee'});
  await initializeLifeEconomy(scene,{actorId,openingBalance:0,wages:[{productId:'coffee',amount:12}],
    stock:[{sku:'desk-lamp',entityId:'shop_lamp',price:8,shopSupportId:'shop_counter'}]});
}
const support=(scene,objectId)=>Boolean(objectId)&&scene.verify([{id:'coffee-delivered',kind:'relation-exists',subject:objectId,predicate:'ON',object:'cafe_guest_table'}]).verification.status==='verified';
export async function readLifeCafe(scene,economy){
  const state=await commerce(scene,{operation:'status'}),order=state.orders?.find(o=>o.orderId===orderId);
  if(!order)fail('LIFE_CAFE_ORDER_MISSING');
  const wallet=economy.status(),stock=state.inventory?.find(i=>i.ownerId==='cafe_station'&&i.itemId==='coffee_beans')?.available;
  if(!Number.isSafeInteger(stock))fail('LIFE_CAFE_STOCK_MISSING');
  const supported=support(scene,order.objectId);
  if(order.status==='completed'&&!supported)fail('LIFE_CAFE_DELIVERY_UNVERIFIED');
  return {balance:wallet.balance,orderStatus:order.status,orderId,objectId:order.objectId??null,stock,receipts:wallet.receipts,supported,lamp:readLifeLamp(scene,wallet)};
}
export async function fulfillLifeCoffee(scene,economy,physical){
  const initial=await readLifeCafe(scene,economy);
  if(initial.orderStatus!=='pending'||initial.receipts.length)fail('LIFE_CAFE_REVIEW_REQUIRED');
  const act=(operation,extra={})=>commerce(scene,{operation,actorId,orderId,...extra});
  await physical({action:'navigate',position:[-1.6,0,-.65]});
  for(const op of ['claim','reserve','start'])await act(op);
  const collected=await act('collect');
  const objectId=(collected.objectId??(await readLifeCafe(scene,economy)).objectId);
  if(!objectId)fail('LIFE_CAFE_CUP_MISSING');
  await physical({action:'pickup',target:objectId});
  await act('pickup',{objectId});
  await physical({action:'place',target:'cafe_guest_table',surfaceId:'top'});
  const delivered=await act('deliver',{objectId});
  if(delivered.status!=='completed'||!support(scene,objectId))fail('LIFE_CAFE_DELIVERY_UNVERIFIED');
  const wage=await economy.claimWage({orderId});
  return {orderId,objectId,wage};
}
