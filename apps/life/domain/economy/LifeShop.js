import {displayAssets} from './WorkshopGoods.js';
const fail=code=>{throw Object.assign(Error(code),{code});};
export const lampId='shop_lamp',sku='desk-lamp',counter='shop_counter',desk='home_desk';
const supported=(scene,target)=>scene.verify([{id:'life-lamp-support',kind:'relation-exists',subject:lampId,predicate:'ON',object:target}]).verification.status==='verified';
export function readLifeLamp(scene,wallet){
  const item=wallet.stock.find(i=>i.sku===sku&&i.entityId===lampId&&i.shopSupportId===counter);
  if(!item)fail('LIFE_SHOP_LAMP_MISSING');
  const installed=supported(scene,desk),onCounter=supported(scene,counter);
  if(installed&&!item.ownerId||
      item.ownerId!==null&&!(installed||onCounter))fail('LIFE_SHOP_SUPPORT_UNVERIFIED');
  return {ownerId:item.ownerId,price:item.price,installed,onCounter};
}
export function committedLifeObjects(scene){
  const displays=scene.snapshot().objects.filter(o=>o.id==='cafe_table_a'||o.id==='cafe_table_b'||Object.hasOwn(displayAssets,o.id)).map(o=>o.id);
  return Object.fromEntries([lampId,desk,counter,...displays].map(id=>{
    const {position,quaternion}=scene.inspectPhysics({id});
    return [id,{position:[...position],quaternion:[...quaternion]}];
  }));
}
export async function buyLifeLamp(scene,economy,physical,requestId){
  await physical({action:'navigate',position:[7,0,-.45]});
  if(!supported(scene,counter))fail('LIFE_SHOP_LAMP_NOT_ON_COUNTER');
  return {objectId:lampId,purchase:await economy.buy({sku,requestId})};
}
export async function placeLifeLamp(scene,economy,physical){
  const wallet=economy.status(),lamp=readLifeLamp(scene,wallet);
  if(lamp.ownerId!==wallet.actorId||!lamp.onCounter||lamp.installed)fail('LIFE_SHOP_PLACE_UNAVAILABLE');
  await physical({action:'pickup',target:lampId});
  await physical({action:'place',target:desk,surfaceId:'top'});
  if(!supported(scene,desk))fail('LIFE_SHOP_SUPPORT_UNVERIFIED');
  return {objectId:lampId,supportId:desk};
}
