import { expect, it } from 'vitest';
import { normalizeExecution } from '../../apps/agent-host/AgentExecution.js';

it.each(['cancelled','quarantined'])('preserves the %s job receipt in both adapters', status => {
  const call = {name:'scene_interact',callId:'j1'};
  const result = {content:[{type:'text',text:JSON.stringify({status,result:{mutation:'unknown',verification:{status:'unverified'}}})}]};
  const pi = normalizeExecution('pi',[{...call,result}]);
  const dsh = normalizeExecution('dsh',[{type:'tool/call',data:call},{type:'tool/result',data:{message:{...result,toolCallId:'j1'}}}]);
  expect(dsh).toEqual(pi);
  expect(pi[0]).toMatchObject({operationOutcome:{execution:status,mutation:'unknown',verification:'unverified'},outcome:{state:'failed'}});
});
