import * as z from 'zod/v4';

const id=z.string().min(1).max(128);
const credits=z.int().min(0).max(1_000_000_000);
const price=credits.min(1);
const wage=z.strictObject({productId:id,amount:price});
const item=z.strictObject({sku:id,entityId:id,price,shopSupportId:id.optional()});
const definition=z.strictObject({
  actorId:id,openingBalance:credits.default(0),
  wages:z.array(wage).max(128),stock:z.array(item).max(512)
});
const money=z.strictObject({id:z.string().max(256),actorId:id,amount:price});
const receipts=z.discriminatedUnion('kind',[
  money.extend({kind:z.literal('wage'),orderId:id,productId:id}),
  money.extend({kind:z.literal('purchase'),requestId:id,sku:id,entityId:id})
]);
const wallet=z.strictObject({definition,state:z.strictObject({
  balance:credits,receipts:z.array(receipts).max(10_000)
})});
const wageRequest=z.strictObject({orderId:id});
const purchaseRequest=z.strictObject({sku:id,requestId:id});

const fail=(code)=>{throw Object.assign(new Error(code),{code});};
const check=(ok,code)=>{if(!ok)fail(code);};
const unique=(values)=>new Set(values).size===values.length;
const receiptId=(kind,key)=>kind+':'+key;
const extensionId='agentscape.life.economy';

// Definitions are fixed at trusted initialization, and never mutated by a trade.
// The balance is checked against receipts; stock ownership is derived from receipts,
// so there is no second writable inventory count or detached virtual lamp.
function parseWallet(input) {
  const value=wallet.parse(input),{definition:d,state:s}=value;
  check(unique(d.wages.map(w=>w.productId))&&unique(d.stock.map(i=>i.sku))&&
    unique(d.stock.map(i=>i.entityId)),'LIFE_ECONOMY_INVALID_DEFINITION');
  const wages=new Map(d.wages.map(w=>[w.productId,w.amount]));
  const stock=new Map(d.stock.map(i=>[i.sku,i]));
  const ids=new Set(),owned=new Set();
  let balance=d.openingBalance;
  for(const r of s.receipts){
    check(r.actorId===d.actorId&&!ids.has(r.id),'LIFE_ECONOMY_INVALID_RECEIPT');
    ids.add(r.id);
    if(r.kind==='wage'){
      check(r.id===receiptId(r.kind,r.orderId)&&wages.get(r.productId)===r.amount,
        'LIFE_ECONOMY_INVALID_RECEIPT');
      balance+=r.amount;
    }else{
      const i=stock.get(r.sku);
      check(i&&i.entityId===r.entityId&&i.price===r.amount&&!owned.has(i.sku)&&
        r.id===receiptId(r.kind,r.requestId),'LIFE_ECONOMY_INVALID_RECEIPT');
      owned.add(i.sku);
      balance-=r.amount;
    }
    check(balance>=0&&balance<=1_000_000_000,'LIFE_ECONOMY_INVALID_BALANCE');
  }
  check(s.balance===balance,'LIFE_ECONOMY_INVALID_BALANCE');
  return value;
}

export const lifeEconomyCodec=Object.freeze({id:extensionId,version:1,parse:parseWallet});
function assertActor(scene,actorId){
  check(scene.actors().agents.some(a=>a.id===actorId),'LIFE_ECONOMY_ACTOR_UNAVAILABLE');
}
function active(snapshot,entityId){
  return snapshot.objects.find(o=>o.id===entityId&&o.active!==false);
}
function stockEntity(scene,item){
  const snapshot=scene.snapshot(),entity=active(snapshot,item.entityId);
  check(entity&&!entity.state?.heldBy,'LIFE_ECONOMY_STOCK_UNAVAILABLE');
  if(item.shopSupportId)check(
    active(snapshot,item.shopSupportId)&&snapshot.relations?.some(r=>
      r.subject===item.entityId&&r.predicate==='ON'&&r.object===item.shopSupportId),
    'LIFE_ECONOMY_STOCK_UNAVAILABLE');
}

function view(value){
  const {definition:d,state:s}=value;
  const owners=new Map(s.receipts.filter(r=>r.kind==='purchase').map(r=>[r.sku,r.actorId]));
  return {actorId:d.actorId,balance:s.balance,stock:d.stock.map(i=>({...i,ownerId:owners.get(i.sku)??null})),
    receipts:structuredClone(s.receipts)};
}

// Trusted game bootstrap only. Never expose this operation or the raw Scene
// facade to an untrusted resident / LLM. A saved wallet cannot be reseeded.
export async function initializeLifeEconomy(scene,input){
  const revision=scene.getRevision();
  check(scene.extensionState.get(extensionId)===undefined,'LIFE_ECONOMY_ALREADY_INITIALIZED');
  const d=definition.parse(input);
  assertActor(scene,d.actorId);
  const snapshot=scene.snapshot();
  for(const i of d.stock)check(active(snapshot,i.entityId)&&
    (!i.shopSupportId||active(snapshot,i.shopSupportId)),'LIFE_ECONOMY_STOCK_UNAVAILABLE');
  const value=parseWallet({definition:d,state:{balance:d.openingBalance,receipts:[]}});
  await scene.extensionState.set(extensionId,value,{required:true,expectedRevision:revision});
  return view(value);
}

// Actor identity comes from the trusted host, never from either command payload.
export function createLifeEconomy(scene,{actorId}){
  id.parse(actorId);
  const read=()=>{
    const revision=scene.getRevision(),value=scene.extensionState.get(extensionId);
    check(value,'LIFE_ECONOMY_NOT_INITIALIZED');
    check(actorId===value.definition.actorId,'LIFE_ECONOMY_ACTOR_FORBIDDEN');
    assertActor(scene,actorId);
    return {revision,value};
  };
  async function post(value,revision,receipt,delta){
    check(value.state.receipts.length<10_000,'LIFE_ECONOMY_RECEIPT_LIMIT');
    value.state.balance+=delta;
    value.state.receipts.push(receipt);
    // One Scene Runtime mutation captures balance/receipt/stock ownership in the
    // same world snapshot. CAS refuses a trade whose observed version changed.
    await scene.extensionState.set(extensionId,value,{required:true,expectedRevision:revision});
    return structuredClone(receipt);
  }
  return Object.freeze({
    status(){return view(read().value);},
    async claimWage(input){
      const {orderId}=wageRequest.parse(input),{revision,value}=read();
      const key=receiptId('wage',orderId);
      const existing=value.state.receipts.find(r=>r.id===key);
      if(existing)return structuredClone(existing);
      const {value:commerce}=await scene.commerce({operation:'status',orderId});
      const order=commerce.orders?.find(o=>o.orderId===orderId);
      check(order&&order.status==='completed'&&order.actorId===actorId,'LIFE_ECONOMY_ORDER_UNVERIFIED');
      const policy=value.definition.wages.find(w=>w.productId===order.productId);
      check(policy,'LIFE_ECONOMY_WAGE_UNCONFIGURED');
      check(value.state.balance+policy.amount<=1_000_000_000,'LIFE_ECONOMY_BALANCE_LIMIT');
      return post(value,revision,{id:key,kind:'wage',actorId,orderId,productId:order.productId,amount:policy.amount},policy.amount);
    },
    async buy(input){
      const {sku,requestId}=purchaseRequest.parse(input),{revision,value}=read();
      const key=receiptId('purchase',requestId);
      const existing=value.state.receipts.find(r=>r.id===key);
      if(existing){
        check(existing.sku===sku,'LIFE_ECONOMY_REQUEST_CONFLICT');
        return structuredClone(existing);
      }
      const product=value.definition.stock.find(i=>i.sku===sku);
      check(product,'LIFE_ECONOMY_UNKNOWN_SKU');
      check(!value.state.receipts.some(r=>r.kind==='purchase'&&r.sku===sku),'LIFE_ECONOMY_SOLD_OUT');
      check(value.state.balance>=product.price,'LIFE_ECONOMY_INSUFFICIENT_BALANCE');
      stockEntity(scene,product);
      return post(value,revision,{id:key,kind:'purchase',actorId,requestId,sku,entityId:product.entityId,amount:product.price},-product.price);
    }
  });
}
