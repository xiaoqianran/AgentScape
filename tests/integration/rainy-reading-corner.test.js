import {it,expect} from 'vitest';
import {proveRainyBaseline,proveRainyAvailability,proveInterruptedWetRecipe,proveConditionObservationBoundary,proveLimitedKnowledge} from '../../examples/rainy-reading-corner/proof.mjs';

it('observes independent physical weather, sign power and live resident candidates in an authored reading corner',async()=>{
  const result=await proveRainyBaseline();
  expect(result.physicalCandidatesUnaffectedByWetness).toBe(true);
  console.log('rainy-reading-baseline',JSON.stringify(result));
},60000);

it('uses an optional same-target live surface condition without treating permission or stored weather as availability',async()=>{
  const result=await proveRainyAvailability();
  expect(result).toMatchObject({oldJobUnknown:true,retiredInert:true,boardUnarmed:true});
  console.log('rainy-reading-availability',JSON.stringify(result));
},60000);

it('rechecks wetness before each actual job and retains the first receipt from a physically interrupted recipe in another layout',async()=>{
  const result=await proveInterruptedWetRecipe();
  expect(result).toMatchObject({partialEvidence:1,secondJobCreated:false});
  console.log('rainy-reading-interruption',JSON.stringify(result));
},60000);

it('does not sample a hidden or broadly revoked condition after a real previous job, wet or dry',async()=>{
  const result=await proveConditionObservationBoundary();
  expect(result).toHaveLength(4);
  expect(result.every(row=>row.queries===0&&row.jobs===1)).toBe(true);
  console.log('rainy-reading-observation-boundary',JSON.stringify(result));
},60000);

it('does not change rule, model, utility or duo plans for equal observations and different hidden moisture; learns only from a proximal probe',async()=>{
  expect(await proveLimitedKnowledge()).toMatchObject({samePolicyPackage:true,observation:{status:'observed',value:'wet'},history:{status:'historical',value:'wet'},revoked:true});
},60000);
