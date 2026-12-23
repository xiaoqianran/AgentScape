import {expect,it} from 'vitest';
import {TemporalEvidence} from '../../modules/world/verification/TemporalEvidence.js';
const make=()=>new TemporalEvidence({startTick:10,events:['loaded','sound','heard','departed','wrong']});
const checks=[{id:'ordered',kind:'sequence',events:['loaded','sound','heard','departed'],allowSameTickAfter:['heard']},
  {id:'safe',kind:'never',events:['wrong']}];
it('checks strict order with one explicit same-tick allowance and sticky first facts',()=>{
  const e=make();e.step(11);e.record('loaded',11);e.step(12);e.record('sound',12);e.record('heard',12);
  e.step(13);e.record('departed',13);e.record('heard',13);
  expect(e.at('heard')).toBe(12);
  expect(e.evaluate(checks,13).checks.every(c=>c.verified)).toBe(true);
  e.step(14);e.record('wrong',14);
  expect(e.evaluate(checks,14).checks[1]).toMatchObject({verified:false,reason:'FORBIDDEN_EVENT_OBSERVED'});
});
it('missing signal and early departure fail, even after all events are recorded',()=>{
  const e=make();e.step(11);e.record('departed',11);e.step(12);e.record('loaded',12);
  expect(e.evaluate(checks,12).checks[0].reason).toBe('REQUIRED_EVENT_MISSING');
  e.step(13);e.record('sound',13);e.record('heard',13);e.step(14);e.record('departed',14);
  expect(e.evaluate(checks,14).checks[0].reason).toBe('EVENT_ORDER_INVALID');
});
it('gaps, unobserved end, or stale event timestamps cannot prove absence',()=>{
  const e=make();expect(e.evaluate(checks,11).checks[1].reason).toBe('TEMPORAL_COVERAGE_INCOMPLETE');
  e.step(12);expect(e.evaluate(checks,12).checks[1].reason).toBe('TEMPORAL_COVERAGE_INCOMPLETE');
  const f=make();f.step(11);expect(f.record('wrong',10)).toBe(false);
  expect(f.evaluate(checks,11).checks[1].reason).toBe('TEMPORAL_COVERAGE_INCOMPLETE');
});
