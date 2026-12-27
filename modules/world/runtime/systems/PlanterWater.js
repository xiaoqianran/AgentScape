// Bounded optional gameplay water balance. Units: litres, metres, seconds.
// No fluid solver, atmospheric feedback, species model or graphical state.
export const MAX_PLANTER_LEDGER_L=1e9;
const clamp=value=>Math.min(1,Math.max(0,value));
const waterFactor=(water,capacity)=>clamp(water/(capacity*.35));
const perSecond=(mmPerHour,area)=>mmPerHour*area/3600; // 1 mm * 1 m² = 1 L
export const emptyPlantLedger=()=>({rainL:0,irrigationL:0,evaporationL:0,transpirationL:0,overflowL:0});
const fail=()=>{throw Object.assign(new Error('PLANTER_SIMULATION_LIMIT'),{code:'PLANTER_SIMULATION_LIMIT'});};
// Kahan residuals are sub-ULP arithmetic, not world state. Keep them only in
// the live immutable value; snapshotted ledger totals stay ordinary JSON.
const compensation=Symbol('plant-ledger-compensation');
function compensated(sum,correction,increment){
  if(increment===0)return [sum,correction];
  const adjusted=increment-correction,next=sum+adjusted;
  return [next,(next-sum)-adjusted];
}

// All samples refer to current exact physical bindings. Beds are ordered by
// stable ID by the host. Allocate scarce shared water proportionally, then
// commit all independent bed results together.
export function advancePlanterWater(state,samples){
  const dt=state.fixedDt,{rainMmPerHour,evaporationMmPerHour,transpirationMmPerHour}=state.model;
  if(!Number.isFinite(dt)||dt<.001||dt>1)fail();
  const demands=state.beds.map(bed=>{
    const sample=samples.get(bed.id);
    return sample&&bed.irrigation?bed.irrigation.flowLps*sample.irrigationFraction*dt:0;
  });
  const total=demands.reduce((sum,n)=>sum+n,0),available=Math.min(total,state.tank?.waterL??0);
  const ratio=total>0?available/total:0;
  let used=0;
  const beds=state.beds.map((bed,index)=>{
    const sample=samples.get(bed.id);if(!sample)return bed;
    const irrigationL=Math.min(demands[index]*ratio,Math.max(0,available-used));used+=irrigationL;
    const rainL=sample.exposed?perSecond(rainMmPerHour,bed.areaM2)*sample.rain*dt:0;
    const supplied=bed.waterL+rainL+irrigationL;
    const overflowL=Math.max(0,supplied-bed.capacityL);
    let waterL=Math.min(bed.capacityL,supplied);
    const heat=Math.max(.1,1+(sample.temperatureC-20)/30);
    const evaporationL=Math.min(waterL,perSecond(evaporationMmPerHour,bed.areaM2)*dt
      *(1-sample.humidity)*(1+sample.wind/5)*heat);
    waterL-=evaporationL;
    const temperature=clamp(1-Math.abs(sample.temperatureC-bed.optimumC)/bed.toleranceC);
    const light=sample.daylight*bed.lightTransmission;
    const transpirationL=Math.min(waterL,perSecond(transpirationMmPerHour,bed.areaM2)*dt
      *temperature*light*waterFactor(waterL,bed.capacityL)*bed.health*(.2+.8*bed.growth));
    waterL-=transpirationL;
    const water=waterFactor(waterL,bed.capacityL);
    const health=clamp(bed.health+dt*(2*Math.min(water,temperature)-1)/bed.stressSeconds);
    const growth=clamp(bed.growth+dt/bed.growthSeconds*water*temperature*light*health);
    const ledger={},residual={};
    for(const [key,increment] of Object.entries({rainL,irrigationL,evaporationL,transpirationL,overflowL})){
      [ledger[key],residual[key]]=compensated(bed.ledger[key],bed[compensation]?.[key]??0,increment);
    }
    const ageTicks=bed.ageTicks+1;
    if(!Number.isSafeInteger(ageTicks)||Object.values(ledger).some(n=>!Number.isFinite(n)||n>MAX_PLANTER_LEDGER_L)||
      ![waterL,growth,health].every(Number.isFinite))fail();
    const next={...bed,waterL,growth,health,ageTicks,ledger};
    Object.defineProperty(next,compensation,{value:residual});
    return next;
  });
  // Delivery is counted once in the bed ledgers; tank balance derives from
  // those compensated totals rather than accumulating a second drifting sum.
  const tank=state.tank?{...state.tank,waterL:Math.max(0,state.tank.initialWaterL-beds.reduce((sum,bed)=>sum+bed.ledger.irrigationL,0))}:null;
  return {...state,beds,tank};
}
