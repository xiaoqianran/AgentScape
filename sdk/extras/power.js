// Optional bounded electrical load accounting, not a voltage/circuit solver.
// All device bindings are trusted synchronous host leases; snapshots are data only.
const fail=code=>{throw Object.assign(new Error(code),{code});};
const MAX_LOADS=32,MAX_MW=1_000_000_000;
// Opaque host identity lease only; no device state or cross-circuit registry.
const boundConsumers=new WeakSet();
const idOk=id=>typeof id==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id);
const bool=value=>{if(typeof value!=='boolean')fail('POWER_BUS_INVALID_BOOLEAN');return value;};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  [Object.prototype,null].includes(Object.getPrototypeOf(value))&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const mw=value=>{
  if(typeof value!=='number'||!Number.isFinite(value))fail('POWER_BUS_INVALID_WATTS');
  const units=Math.round(value*1000);
  if(units<1||units>MAX_MW||Math.abs(value*1000-units)>1e-6)fail('POWER_BUS_INVALID_WATTS');
  return units;
};
const dtOf=dt=>{if(typeof dt!=='number'||!Number.isFinite(dt)||dt<.001||dt>1)fail('POWER_BUS_INVALID_DT');return dt;};
const safeEnergy=value=>{if(!Number.isSafeInteger(value)||value<0)fail('POWER_BUS_INVALID_ENERGY');return value;};
const sortLoads=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0;
function parseSnapshot(value){
  const keys=['schema','schemaVersion','capacityW','fixedDt','supplyOn','tripped','energyMilliWattTicks','loads'];
  if(!exact(value,keys)||value.schema!=='agentscape.power-bus'||value.schemaVersion!==1||
    !Array.isArray(value.loads)||value.loads.length>MAX_LOADS)fail('POWER_BUS_INVALID_SNAPSHOT');
  const ids=new Set(),loads=Array.from(value.loads,row=>{
    if(!exact(row,['id','ratedW','requested'])||!idOk(row.id)||ids.has(row.id))fail('POWER_BUS_INVALID_LOAD');
    ids.add(row.id);
    return {id:row.id,ratedW:mw(row.ratedW)/1000,requested:bool(row.requested)};
  }).sort(sortLoads);
  return {schema:value.schema,schemaVersion:1,capacityW:mw(value.capacityW)/1000,
    fixedDt:dtOf(value.fixedDt),supplyOn:bool(value.supplyOn),tripped:bool(value.tripped),
    energyMilliWattTicks:safeEnergy(value.energyMilliWattTicks),loads};
}
export const powerBusStateCodec=Object.freeze({id:'agentscape.power-bus',version:1,parse:parseSnapshot});
const sync=value=>{
  if(value&&typeof value.then==='function'){Promise.resolve(value).catch(()=>{});fail('POWER_BUS_ASYNC_BINDING');}
  return value;
};

export function createPowerBus({capacityW,fixedDt=1/60,supplyOn=true,snapshot}={}){
  const capacity=mw(capacityW),dt=dtOf(fixedDt),saved=snapshot===undefined?null:parseSnapshot(snapshot);
  if(saved&&(mw(saved.capacityW)!==capacity||saved.fixedDt!==dt))fail('POWER_BUS_CONFIG_MISMATCH');
  bool(supplyOn);
  let supply=saved?.supplyOn??supplyOn,tripped=saved?.tripped??false,
    energy=saved?.energyMilliWattTicks??0,closed=false,busy=false,faulted=false,
    reason=tripped?'RESTORED_TRIP':null;
  const records=new Map((saved?.loads??[]).map(row=>[row.id,{
    id:row.id,rated:mw(row.ratedW),requested:row.requested,armed:false,binding:null,powered:null
  }]));
  const rows=()=>[...records.values()].sort(sortLoads);
  function transaction(fn){
    if(closed)fail('POWER_BUS_CLOSED');
    if(busy)fail('POWER_BUS_REENTRANT');
    busy=true;try{return fn();}finally{busy=false;}
  }
  const expected=row=>Boolean(supply&&!tripped&&row.binding&&!row.retiring&&row.requested&&row.armed);
  const armed=row=>Boolean(row.binding&&!row.retiring&&row.requested&&row.armed);
  const demand=()=>{let sum=0;for(const row of records.values())if(armed(row))sum+=row.rated;return sum;};
  const readActual=row=>{
    try{
      const value=sync(row.binding.readPowered());
      return row.powered=typeof value==='boolean'?value:null;
    }catch{return row.powered=null;}
  };
  function apply(row,on){
    const before=readActual(row);
    if(before===on)return true;
    if(on&&before===null)return false;
    let ok=true;
    try{sync(row.binding.setPowered(on));}catch{ok=false;}
    return readActual(row)===on&&ok;
  }
  // Exact trusted retirement is distinct from an unreadable still-live output.
  function release(row){
    boundConsumers.delete(row.binding.identity);row.binding=null;records.delete(row.id);
  }
  function retirement(row){
    try{return row.binding.isRetired?bool(sync(row.binding.isRetired())):false;}
    catch{return null;}
  }
  function sweepRetired(){
    let ok=true;
    for(const row of rows())if(row.binding){
      const retired=retirement(row);
      if(retired===true)release(row);else if(retired===null)ok=false;
    }
    return ok;
  }
  function stopAll(){
    let ok=sweepRetired();
    for(const row of rows())if(row.binding&&!apply(row,false))ok=false;
    if(!ok)faulted=true;
    return ok;
  }
  function trip(cause){
    tripped=true;reason=cause;if(cause==='OUTPUT_FAULT')faulted=true;
    stopAll();
  }
  // External device changes are not credited as delivered electric energy.
  function audit(){
    if(!sweepRetired()){trip('OUTPUT_FAULT');return;}
    for(const row of records.values())if(row.binding&&readActual(row)!==expected(row)){trip('OUTPUT_FAULT');break;}
  }
  function reconcile(){
    if(supply&&!tripped){
      const needed=demand();
      if(needed>capacity)trip('OVERLOAD');
      else if(!Number.isSafeInteger(energy+needed))trip('ENERGY_LIMIT');
    }
    if(!supply||tripped){if(!stopAll()){tripped=true;reason='OUTPUT_FAULT';faulted=true;}return;}
    // Turn unwanted loads off before turning new loads on.
    const bound=rows().filter(row=>row.binding);
    for(const row of [...bound.filter(row=>!expected(row)),...bound.filter(expected)]){
      if(!apply(row,expected(row))){trip('OUTPUT_FAULT');return;}
    }
  }
  function state(){
    let requested=0,armedMW=0,delivered=0,unverified=false;
    const loads=rows().map(row=>{
      const bound=Boolean(row.binding),want=expected(row);
      if(row.requested)requested+=row.rated;if(armed(row))armedMW+=row.rated;
      // An unbound restored request is a preference, not a live load.
      const deliveredMW=!bound?0:row.powered!==want?null:want?row.rated:0;
      if(deliveredMW===null)unverified=true;else delivered+=deliveredMW;
      return {id:row.id,ratedW:row.rated/1000,requested:row.requested,armed:row.armed,bound,
        quarantined:Boolean(row.quarantined),powered:bound?row.powered:null,deliveredW:deliveredMW===null?null:deliveredMW/1000};
    });
    return {capacityW:capacity/1000,fixedDt:dt,supplyOn:supply,tripped,faulted,reason,
      requestedW:requested/1000,armedW:armedMW/1000,deliveredW:unverified?null:delivered/1000,
      energyJ:energy*dt/1000,loads};
  }
  function bindLoad({id,ratedW,identity,setPowered,readPowered,isRetired}={}){
    return transaction(()=>{
      if(!idOk(id)||!identity||typeof identity!=='object'||typeof setPowered!=='function'||typeof readPowered!=='function'||(isRetired!==undefined&&typeof isRetired!=='function'))fail('POWER_BUS_INVALID_LOAD');
      const rated=mw(ratedW);audit();
      if(boundConsumers.has(identity))fail('POWER_BUS_CONSUMER_IN_USE');
      const previous=records.get(id);
      if(previous?.binding)fail('POWER_BUS_DUPLICATE_LOAD');
      if(previous&&previous.rated!==rated)fail('POWER_BUS_LOAD_MISMATCH');
      if(!previous&&records.size>=MAX_LOADS)fail('POWER_BUS_LOAD_LIMIT');
      const row={id,rated,requested:previous?.requested??false,armed:false,powered:null,retiring:false,quarantined:false,
        binding:{identity,setPowered,readPowered,isRetired}};
      // Do not accept an already-active or unverified device as a grant.
      boundConsumers.add(identity);
      records.set(id,row);
      const retired=retirement(row);
      if(retired===true){release(row);if(previous)records.set(id,previous);fail('POWER_BUS_LOAD_STALE');}
      if(retired===null||!apply(row,false)){
        // Admission failed, but a live output may still be energized. Retain
        // exclusive ownership until actual off (or exact retirement) is proved.
        row.retiring=row.quarantined=true;row.requested=false;
        trip('OUTPUT_FAULT');fail('POWER_BUS_BINDING_UNVERIFIED');
      }
      const live=()=>{if(records.get(id)!==row||!row.binding)fail('POWER_BUS_LOAD_STALE');};
      return Object.freeze({
        request(on){return transaction(()=>{audit();live();if(row.retiring)fail('POWER_BUS_LOAD_STALE');bool(on);row.requested=on;row.armed=on;reconcile();live();return state().loads.find(load=>load.id===id);});},
        read(){return transaction(()=>{audit();live();return state().loads.find(load=>load.id===id);});},
        dispose(){
          if(closed||records.get(id)!==row||!row.binding)return false;
          return transaction(()=>{
            audit();if(!row.binding)return true;row.retiring=true;row.armed=false;row.requested=false;
            const ok=apply(row,false);
            if(!ok)trip('OUTPUT_FAULT');
            if(!row.binding)return true;
            if(!ok||row.powered!==false)fail('POWER_BUS_CLEANUP_UNVERIFIED');
            release(row);reconcile();
            return true;
          });
        }
      });
    });
  }
  return Object.freeze({
    bindLoad,
    read(){return transaction(()=>{audit();return state();});},
    setSupply(on){return transaction(()=>{bool(on);audit();supply=on;reconcile();return state();});},
    resetBreaker(){return transaction(()=>{
      audit();if(!supply)fail('POWER_BUS_SUPPLY_OFF');
      if(demand()>capacity)fail('POWER_BUS_OVERLOAD');
      if(!Number.isSafeInteger(energy+demand()))fail('POWER_BUS_ENERGY_LIMIT');
      if(tripped&&!stopAll())fail('POWER_BUS_CLEANUP_UNVERIFIED');
      for(const row of rows())if(row.quarantined)release(row);
      tripped=false;faulted=false;reason=null;reconcile();return state();
    });},
    step(delta){
      return transaction(()=>{
        if(delta!==dt)fail('POWER_BUS_INVALID_DT');audit();
        const value=state();if(value.deliveredW===null)fail('POWER_BUS_OUTPUT_UNVERIFIED');
        // Exact integer milli-watt ticks avoid cumulative floating point drift.
        const next=energy+Math.round(value.deliveredW*1000);
        if(!Number.isSafeInteger(next)){trip('ENERGY_LIMIT');fail('POWER_BUS_ENERGY_LIMIT');}
        energy=next;
        // Stop before the next fixed tick rather than run beyond the meter budget.
        if(!Number.isSafeInteger(energy+demand())&&supply&&!tripped){trip('ENERGY_LIMIT');return state();}
        value.energyJ=energy*dt/1000;return value;
      });
    },
    // Save consistent snapshots with all consumers off, preserving requests as
    // preferences. Reopen/re-arm is a fresh trusted host decision.
    quiesce(){return transaction(()=>{audit();for(const row of rows())row.armed=false;reconcile();return state();});},
    snapshot(){return transaction(()=>{
      audit();
      if(rows().some(row=>row.binding&&(row.quarantined||row.armed||row.powered!==false)))fail('POWER_BUS_QUIESCE_REQUIRED');
      return parseSnapshot({schema:'agentscape.power-bus',schemaVersion:1,capacityW:capacity/1000,fixedDt:dt,
        supplyOn:supply,tripped,energyMilliWattTicks:energy,loads:rows().map(row=>({id:row.id,ratedW:row.rated/1000,requested:row.requested}))});
    });},
    dispose(){
      if(closed)return;
      return transaction(()=>{
        for(const row of rows())row.armed=false;supply=false;
        const ok=stopAll();
        if(!ok){tripped=true;faulted=true;reason='OUTPUT_FAULT';fail('POWER_BUS_CLEANUP_UNVERIFIED');}
        closed=true;
        for(const row of rows())if(row.binding)boundConsumers.delete(row.binding.identity);
        records.clear();
      });
    }
  });
}
