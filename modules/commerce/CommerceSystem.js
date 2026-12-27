import * as z from 'zod/v4';

const id = z.string().min(1).max(128);
const amount = z.int().positive().max(1000000);
const slot = z.strictObject({ownerId:id, itemId:id, quantity:amount.or(z.literal(0)), capacity:amount});
const ingredient = z.strictObject({itemId:id, quantity:amount});
const recipe = z.strictObject({
  productId:id, stationId:id, assetId:id, inputs:z.array(ingredient).min(1).max(32),
  durationTicks:z.int().min(0).max(1000000),
  outputOffset:z.array(z.number().min(-3).max(3)).length(3).optional()
});
const status = z.enum(['pending','claimed','waiting','reserved','producing','ready','carrying','completed','cancelled']);
const orderFields = {orderId:id, customerId:id, destinationId:id, productId:id};
const order = z.strictObject({
  ...orderFields, status, actorId:id.optional(), objectId:id.optional(), finishTick:z.int().nonnegative().optional()
});
const assignment = {orderId:id, actorId:id};
const command = (operation, fields) => z.strictObject({operation:z.literal(operation), ...fields});
export const commerceCommandSchema = z.discriminatedUnion('operation', [
  command('status',{orderId:id.optional(),status:status.optional(),offset:z.int().nonnegative().optional()}),
  command('setup',{inventory:z.array(slot).min(1).max(512),recipes:z.array(recipe).min(1).max(128)}),
  command('transfer',{from:id,to:id,itemId:id,quantity:amount,transferId:id}),
  command('create',orderFields),
  ...['claim','reserve','release','start','cancel'].map(name=>command(name,assignment)),
  command('collect',{...assignment,objectId:id.optional()}),
  command('pickup',{...assignment,objectId:id}),
  command('deliver',{...assignment,objectId:id})
]);

const snapshot = z.strictObject({
  version:z.literal(1), inventory:z.array(slot).max(512), recipes:z.array(recipe).max(128),
  orders:z.array(order).max(10000), transfers:z.array(id).max(10000), tick:z.int().nonnegative()
});

function check(condition, code) {
  if (!condition) throw Object.assign(new Error(code),{code});
}

function unique(values) {
  check(new Set(values).size === values.length,'COMMERCE_DUPLICATE_ID');
}

function getSlot(state, ownerId, itemId) {
  const stock = state.inventory.find(item=>item.ownerId===ownerId && item.itemId===itemId);
  check(stock,'STOCK_NOT_CONFIGURED');
  return stock;
}

function getRecipe(state, productId) {
  const definition = state.recipes.find(item=>item.productId===productId);
  check(definition,'RECIPE_NOT_FOUND');
  return definition;
}

// Reservations are derived so cancelling an order cannot leak reserved units.
function inventoryView(state) {
  // Expand each recipe once, even when many orders reserve the same product.
  const counts = new Map(), reserved = new Map();
  for (const {status,productId} of state.orders) {
    if (status==='reserved' || status==='producing')
      counts.set(productId,(counts.get(productId) ?? 0)+1);
  }
  for (const [productId,count] of counts) {
    const definition = getRecipe(state,productId);
    for (const input of definition.inputs) {
      const stock = getSlot(state,definition.stationId,input.itemId);
      reserved.set(stock,(reserved.get(stock) ?? 0)+input.quantity*count);
    }
  }
  return state.inventory.map(stock=>{
    const held = reserved.get(stock) || 0;
    return {...stock,reserved:held,available:stock.quantity-held};
  });
}

export function validateCommerce(data) {
  const state = snapshot.parse(data);
  unique(state.inventory.map(item=>JSON.stringify([item.ownerId,item.itemId])));
  unique(state.recipes.map(item=>item.productId));
  unique(state.orders.map(item=>item.orderId));
  unique(state.orders.map(item=>item.objectId).filter(Boolean));
  unique(state.transfers);
  for (const definition of state.recipes) {
    unique(definition.inputs.map(item=>item.itemId));
    for (const input of definition.inputs) {
      check(getSlot(state,definition.stationId,input.itemId).capacity>=input.quantity,'CAPACITY_EXCEEDED');
    }
  }
  for (const entry of state.orders) {
    getRecipe(state,entry.productId);
    check(Boolean(entry.objectId)===['ready','carrying','completed'].includes(entry.status),'INVALID_PRODUCT_BINDING');
    check((entry.finishTick!=null)===(entry.status==='producing'),'INVALID_PRODUCTION_TIME');
    check(entry.status==='pending' || entry.actorId,'INVALID_ASSIGNMENT');
  }
  for (const stock of inventoryView(state)) {
    check(stock.available>=0 && stock.quantity<=stock.capacity,'INVALID_INVENTORY');
  }
  return state;
}

// Configured infrastructure and in-flight order bindings must preserve identity.
export function assertCommerceEntityRemovable(world,id) {
  const state=world.commerce;
  if(!state)return;
  const configured=state.inventory.some(item=>item.ownerId===id) ||
    state.recipes.some(item=>item.stationId===id);
  const active=state.orders.some(entry=>!['completed','cancelled'].includes(entry.status) &&
    [entry.actorId,entry.destinationId,entry.objectId].includes(id));
  check(!configured&&!active,'COMMERCE_ENTITY_IN_USE');
}

export function commerceSnapshot(world) {
  return {...structuredClone(world.commerce),tick:world.simulation.tick};
}

export function restoreCommerce(world,data) {
  world.commerce = data ? validateCommerce(data) : null;
  if (!world.commerce) return;
  for (const entry of world.commerce.orders) {
    if (entry.finishTick!=null) entry.finishTick=world.simulation.tick+Math.max(0,entry.finishTick-data.tick);
  }
}

export function commerceStatus(world,args) {
  const state = world.commerce;
  if (!state) return {configured:false};
  const orders = state.orders.filter(entry=>(!args.orderId || entry.orderId===args.orderId) &&
    (!args.status || entry.status===args.status));
  const offset = args.offset || 0;
  return structuredClone({configured:true,tick:world.simulation.tick,inventory:inventoryView(state),
    recipes:state.recipes,total:orders.length,orders:orders.slice(offset,offset+50)});
}

function entity(world,key) {
  const record = world.store.get(key);
  check(record && record.active!==false,'COMMERCE_ENTITY_MISSING');
  return record;
}

function supported(world,subject,object,predicate='ON') {
  world.sceneGraph.update();
  return world.sceneGraph.list({subject,object,predicate}).length>0;
}

async function collect(world,state,entry,definition,args) {
  check(entry.status==='producing' && world.simulation.tick>=entry.finishTick,'PRODUCTION_NOT_READY');
  const station = entity(world,definition.stationId);
  let objectId = args.objectId;
  if (objectId) {
    const record = entity(world,objectId);
    check(record.assetId===definition.assetId && !world.interactions.isHeld(objectId),'INVALID_PRODUCT');
    check(!state.orders.some(item=>item.objectId===objectId),'PRODUCT_ALREADY_USED');
    check(supported(world,objectId,station.id) || supported(world,objectId,station.id,'INSIDE'),'PRODUCT_NOT_AT_STATION');
  } else {
    check(definition.outputOffset,'OUTPUT_POSITION_REQUIRED');
    objectId = 'product_'+crypto.randomUUID();
    const position = station.object.position.toArray().map((value,index)=>value+definition.outputOffset[index]);
    await world.spawn(definition.assetId,{id:objectId,position});
  }
  for (const input of definition.inputs) {
    getSlot(state,station.id,input.itemId).quantity-=input.quantity;
  }
  delete entry.finishTick;
  entry.objectId=objectId;
  entry.status='ready';
}

// Called inside WorldRuntime.mutate, including spawning and stock settlement.
export async function commerceMutation(world,args) {
  const state = structuredClone(world.commerce);
  if (args.operation==='setup') {
    check(!state,'COMMERCE_ALREADY_CONFIGURED');
    for (const stock of args.inventory) entity(world,stock.ownerId);
    for (const definition of args.recipes) {
      const manifest = world.assetModule.getManifest(definition.assetId);
      check(manifest && manifest.type!=='agent','INVALID_PRODUCT');
    }
    world.commerce=validateCommerce({version:1,tick:world.simulation.tick,orders:[],transfers:[],
      inventory:args.inventory,recipes:args.recipes});
    return commerceStatus(world,{});
  }
  check(state,'COMMERCE_NOT_CONFIGURED');
  const inventory = inventoryView(state);
  if (args.operation==='transfer') {
    check(!state.transfers.includes(args.transferId),'TRANSFER_ALREADY_APPLIED');
    check(state.transfers.length<10000 && args.from!==args.to,'INVALID_TRANSFER');
    entity(world,args.from);
    entity(world,args.to);
    const source=getSlot(state,args.from,args.itemId);
    const target=getSlot(state,args.to,args.itemId);
    check(getSlot({inventory},args.from,args.itemId).available>=args.quantity,'INSUFFICIENT_AVAILABLE');
    check(target.quantity+args.quantity<=target.capacity,'CAPACITY_EXCEEDED');
    source.quantity-=args.quantity;
    target.quantity+=args.quantity;
    state.transfers.push(args.transferId);
    world.commerce=state;
    return {inventory:inventoryView(state)};
  }
  let entry=state.orders.find(item=>item.orderId===args.orderId);
  if (args.operation==='create') {
    check(!entry,'ORDER_ALREADY_EXISTS');
    check(state.orders.length<10000,'ORDER_LIMIT');
    entity(world,args.destinationId);
    getRecipe(state,args.productId);
    const {operation,...fields}=args;
    entry={...fields,status:'pending'};
    state.orders.push(entry);
  } else {
    check(entry,'ORDER_NOT_FOUND');
    check(entity(world,args.actorId).manifest.type==='agent','INVALID_ACTOR');
    check(!entry.actorId || entry.actorId===args.actorId,'ORDER_ALREADY_CLAIMED');
    const definition=getRecipe(state,entry.productId);
    switch (args.operation) {
      case 'claim':
        check(entry.status==='pending','ORDER_ALREADY_CLAIMED');
        entry.actorId=args.actorId;
        entry.status='claimed';
        break;
      case 'cancel':
        check(['pending','claimed','waiting','reserved','producing'].includes(entry.status),'INVALID_ORDER_STATE');
        entry.actorId=args.actorId;
        delete entry.finishTick;
        entry.status='cancelled';
        break;
      case 'release':
        check(['claimed','waiting','reserved'].includes(entry.status),'INVALID_ORDER_STATE');
        delete entry.actorId;
        entry.status='pending';
        break;
      case 'reserve': {
        check(['claimed','waiting'].includes(entry.status),'INVALID_ORDER_STATE');
        entity(world,definition.stationId);
        const enough=definition.inputs.every(input=>
          getSlot({inventory},definition.stationId,input.itemId).available>=input.quantity);
        entry.status=enough?'reserved':'waiting';
        break;
      }
      case 'start':
        check(entry.status==='reserved','INVALID_ORDER_STATE');
        check(!state.orders.some(item=>item.status==='producing' &&
          getRecipe(state,item.productId).stationId===definition.stationId),'STATION_BUSY');
        entry.finishTick=world.simulation.tick+definition.durationTicks;
        entry.status='producing';
        break;
      case 'collect':
        await collect(world,state,entry,definition,args);
        break;
      case 'pickup':
      case 'deliver': {
        check(entry.objectId===args.objectId,'WRONG_PRODUCT');
        const record=entity(world,args.objectId);
        check(record.assetId===definition.assetId,'WRONG_PRODUCT');
        if (args.operation==='pickup') {
          check(entry.status==='ready','INVALID_ORDER_STATE');
          check(world.interactions.heldByAgent(args.actorId)===args.objectId,'PRODUCT_NOT_HELD');
          entry.status='carrying';
        } else {
          check(entry.status==='carrying','INVALID_ORDER_STATE');
          check(!world.interactions.isHeld(args.objectId) && !record.state.heldBy,'PRODUCT_STILL_HELD');
          entity(world,entry.destinationId);
          check(supported(world,args.objectId,entry.destinationId),'WRONG_DESTINATION');
          entry.status='completed';
        }
        break;
      }
      default: throw new Error('INVALID_OPERATION');
    }
  }
  world.commerce=state;
  return structuredClone(entry);
}
