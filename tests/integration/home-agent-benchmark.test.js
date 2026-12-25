import {it,expect} from 'vitest';
import {goals,variants,matchesExpected} from '../../dev/benchmarks/home-agent-goals.mjs';
import {referencePolicy} from '../../dev/benchmarks/home-agent-policy.mjs';
it('uses only offered actions for a new, unrelated arrangement',()=>{
  const decide=referencePolicy(),objective='Put the blue cup down on the study desk.';
  const observation={holding:true,actions:[{id:'opaque-52',verb:'place',targetLabel:'Study desk'}]};
  expect(decide({objective,observation})).toEqual({actionId:'opaque-52'});
  expect(decide({objective,observation:{holding:false,actions:[]}})).toEqual({done:true});
});
it('does not count missing evidence, interrupted reads or initially complete objectives',()=>{
  const row={goal:3,variant:'unavailable',initial:{passed:false},actual:'incomplete',code:'GOAL_UNVERIFIED',final:{passed:false,evidence:{cupPresent:false}}};
  expect(goals.length*variants.length).toBe(30);expect(matchesExpected(row)).toBe(true);
  expect(matchesExpected({...row,code:'VERIFY_FAILED'})).toBe(false);
  expect(matchesExpected({...row,final:{passed:false,evidence:{}}})).toBe(false);
  expect(matchesExpected({...row,initial:{passed:true}})).toBe(false);
});
it('a blocked hinge must have a measured coordinate, not simply an unknown receipt',()=>{
  const row={goal:0,variant:'unavailable',initial:{passed:false},actual:'incomplete',code:'ACTION_OUTCOME_UNKNOWN',final:{passed:false,reason:'JOINT_OUTSIDE_TARGET',evidence:{coordinate:null,desired:-1.35}}};
  expect(matchesExpected(row)).toBe(false);row.final.evidence.coordinate=-.3;
  expect(matchesExpected(row)).toBe(true);row.final.evidence.coordinate=-1.35;expect(matchesExpected(row)).toBe(false);
});
