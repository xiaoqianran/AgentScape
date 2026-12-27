import {it,expect} from 'vitest';
import {advancePlanterWater,emptyPlantLedger,MAX_PLANTER_LEDGER_L} from '../../modules/world/runtime/systems/PlanterWater.js';
import {planterStateCodec} from '../../application/scene/ScenePlanters.js';

const bed=(id,flowLps)=>({id,areaM2:1,capacityL:.2,initialWaterL:0,waterL:0,initialGrowth:0,growth:0,
  initialHealth:1,health:1,ageTicks:0,ledger:emptyPlantLedger(),growthSeconds:1,stressSeconds:1,
  lightTransmission:1,optimumC:20,toleranceC:20,irrigation:{flowLps}});
const sample={exposed:false,temperatureC:20,daylight:1,humidity:0,wind:0,rain:0,irrigationFraction:1};
const state={fixedDt:1,model:{rainMmPerHour:0,evaporationMmPerHour:0,transpirationMmPerHour:0},
  tank:{initialWaterL:.5,waterL:.5},beds:[bed('a',.6),bed('b',1.2)]};
const samples=new Map([['a',sample],['b',sample]]);
it('allocates scarce water proportionally independently of iteration order, without overdraft or overflow loss',()=>{
  const original=structuredClone(state);
  const a=advancePlanterWater(state,samples),b=advancePlanterWater({...state,beds:[...state.beds].reverse()},samples);
  expect(state).toEqual(original);expect(a.tank.waterL).toBe(0);expect(b.tank.waterL).toBe(0);
  for(const x of a.beds){
    const y=b.beds.find(row=>row.id===x.id);
    expect(x.ledger.irrigationL).toBeCloseTo(y.ledger.irrigationL,12);
    expect(x.waterL).toBeCloseTo(y.waterL,12);
    expect(x.ledger.irrigationL-x.ledger.overflowL).toBeCloseTo(x.waterL,12);
    expect(x.waterL).toBeLessThanOrEqual(x.capacityL);expect(x.growth).toBeGreaterThanOrEqual(0);expect(x.growth).toBeLessThanOrEqual(1);
    expect(x.ageTicks).toBe(1);
  }
  expect(a.beds[0].ledger.irrigationL).toBeCloseTo(1/6,12);
  expect(a.beds[1].ledger.irrigationL).toBeCloseTo(1/3,12);
  expect(a.beds[1].ledger.overflowL).toBeCloseTo(1/3-.2,12);
  const next=advancePlanterWater(a,samples);
  expect(next.tank.waterL).toBe(0);expect(next.beds.map(row=>row.ledger.irrigationL)).toEqual(a.beds.map(row=>row.ledger.irrigationL));
});
it('does not produce a partially updated bed when a ledger or elapsed tick exceeds its bound',()=>{
  const overflow={...state,beds:[bed('a',.6),{...bed('b',1.2),ledger:{...emptyPlantLedger(),irrigationL:MAX_PLANTER_LEDGER_L}}]};
  const before=structuredClone(overflow);
  expect(()=>advancePlanterWater(overflow,samples)).toThrow('PLANTER_SIMULATION_LIMIT');
  expect(overflow).toEqual(before);
  const old={...state,beds:[{...bed('a',.6),ageTicks:Number.MAX_SAFE_INTEGER}]};
  expect(()=>advancePlanterWater(old,samples)).toThrow('PLANTER_SIMULATION_LIMIT');
  expect(()=>advancePlanterWater({...state,fixedDt:2},samples)).toThrow('PLANTER_SIMULATION_LIMIT');
  expect(()=>advancePlanterWater({...state,fixedDt:0},samples)).toThrow('PLANTER_SIMULATION_LIMIT');
  const frozen=advancePlanterWater(state,new Map());
  expect(frozen).toEqual(state);
});


it('preserves long-running compensated ledger balance and resumes at a JSON snapshot within physical tolerance',()=>{
  const original={...bed('a',1),assetId:'sample',exposure:{type:'authored',exposed:true},irrigation:null,
    areaM2:100,capacityL:1,growthSeconds:10,stressSeconds:10};
  let running=planterStateCodec.parse({schema:'agentscape.planters',schemaVersion:1,fixedDt:1/60,
    model:{rainMmPerHour:500,evaporationMmPerHour:100,transpirationMmPerHour:100},tank:null,beds:[original]});
  const rain=new Map([['a',{...sample,exposed:true,rain:1,wind:5,irrigationFraction:0}]]);
  for(let i=0;i<200000;i++)running=advancePlanterWater(running,rain);
  const saved=planterStateCodec.parse(JSON.parse(JSON.stringify(running)));
  expect(saved.beds[0].ageTicks).toBe(200000);
  expect(saved.beds[0].ledger.rainL).toBeCloseTo(46296.2962963,6);
  let resumed=saved;
  for(let i=0;i<600;i++){
    running=advancePlanterWater(running,rain);
    resumed=advancePlanterWater(resumed,rain);
  }
  expect(()=>planterStateCodec.parse(running)).not.toThrow();
  expect(()=>planterStateCodec.parse(resumed)).not.toThrow();
  expect(resumed.beds[0].waterL).toBeCloseTo(running.beds[0].waterL,10);
  for(const key of Object.keys(saved.beds[0].ledger))
    expect(resumed.beds[0].ledger[key]).toBeCloseTo(running.beds[0].ledger[key],7);
},30000);