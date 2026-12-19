import { executeAgentRun } from './execution/AgentRunSession.js';
const EMBODIED_STRING_ARGS = Object.freeze({
  approachAndInteract:['actorId','targetId','action','partName'],
  approachAndPickup:['actorId','targetId'],
  approachAndPlace:['actorId','supportId','targetId','surfaceId']
});

const unwrapRedundantQuotedString = (value) => {
  if (typeof value !== 'string') return value;
  const trimmed=value.trim();
  if (trimmed.length < 2 || trimmed[0] !== '"' || trimmed.at(-1) !== '"') return value;
  try {
    const parsed=JSON.parse(trimmed);
    return typeof parsed === 'string' ? parsed : value;
  } catch { return value; }
};

export const normalizeModelToolCall = (call) => {
  if (!call || typeof call !== 'object') return call;
  const args={...(call.args || {})};
  const fields = Object.hasOwn(EMBODIED_STRING_ARGS,call.name) ? EMBODIED_STRING_ARGS[call.name] : null;
  for (const key of fields || []) {
    if (key in args) args[key]=unwrapRedundantQuotedString(args[key]);
  }
  if (fields && args.actorId == null && args.agentId != null) {
    args.actorId=unwrapRedundantQuotedString(args.agentId);
    delete args.agentId;
  }
  if (call.name === 'approachAndPlace' && args.supportId == null && args.targetId != null) {
    args.supportId=args.targetId;
    delete args.targetId;
  }
  return {...call,args};
};

export class ToolCallingAgent {
  constructor({ tools, gateway, log = () => {}, maxSteps = 8, maxRecoveryReadRounds = 4, maxUnchangedFailures = 2, taskSpec = null }) {
    this.tools = tools;
    this.gateway = gateway;
    this.log = log;
    this.maxSteps = maxSteps;
    this.maxRecoveryReadRounds = maxRecoveryReadRounds;
    this.maxUnchangedFailures = maxUnchangedFailures;
    this.taskSpec = taskSpec;
  }

  get mode() { return this.gateway?.isConfigured() ? 'llm' : 'unconfigured'; }

  async run(text, { signal, actor = this.tools.actor, taskSpec = this.taskSpec } = {}) {
    const gateway=this.gateway;
    const requestDecision=async(request)=>{
      const response=await gateway.complete(request,{signal});
      if(signal?.aborted) return response;
      return {...response,toolCalls:response.toolCalls.map(normalizeModelToolCall)};
    };
    return executeAgentRun(this, text, { signal, actor, requestDecision, taskSpec });
  }
}
