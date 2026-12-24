
// Plain legacy synchronous commands have no verifier (null). An explicit admission
// (false), running Job or transaction commit must not resolve an embodied goal.
export const completesMutation = outcome => (outcome?.state === 'verified' && outcome.verified!==false) ||
  (outcome?.state === 'accepted' && outcome.verified !== false);

// A summary label is not evidence. Totals, when supplied, must agree with the checks.
export function hasVerifiedChecks(result,criteria) {
  const checks=result?.checks;
  if(result?.status!=='world-accepted' || !Array.isArray(checks) || !checks.length ||
     !checks.every(check=>check?.verified===true) || (result.failedCount!=null && result.failedCount!==0) ||
     (result.verifiedCount!=null && result.verifiedCount!==checks.length)) return false;
  if(!criteria)return true;
  const ids=new Set(checks.map(check=>check.id));
  return Array.isArray(criteria) && checks.length===criteria.length && ids.size===checks.length &&
    criteria.every(criterion=>typeof criterion?.id==='string' && ids.has(criterion.id));
}

export const stableValue = (value) => {
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key)=>`${JSON.stringify(key)}:${stableValue(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
};

export const mutationIdentity = (call, result = null) => {
  const args = call.args || {};
  if(call.name==='interactScene')return `interactScene:${stableValue(args.interaction || {})}`;
  const keys = ['actorId','id','targetId','supportId','blockerId','blockerPartName','blockerAction','action','assetId','instanceId','end'];
  const scope = Object.fromEntries(keys.filter((key)=>args[key] != null).map((key)=>[key,args[key]]));
  if (call.name === 'addSceneModel' && args.model?.id != null) scope.modelId = args.model.id;
  const partName = args.partName ?? result?.partName ?? result?.interaction?.part ?? result?.actionSweep?.partName;
  if (partName != null) scope.partName=partName;
  return `${call.name}:${stableValue(scope)}`;
};

export const worldMutationRevisionId=(entry)=>{
  if(entry?.tool==='runWorldPipeline') return entry.args?.plan?.revision?.id || null;
  if(entry?.tool==='recompileWorldRevision') return entry.args?.proposal?.nextRevisionId || null;
  return null;
};

export const worldPlanIdentity = (call) => {
  if(call?.name!=='runWorldPipeline') return null;
  const plan=call.args?.plan || {};
  const {revision:_revision,provenance:_provenance,...semanticPlan}=plan;
  return `runWorldPipeline:${stableValue({plan:semanticPlan})}`;
};

export const worldProposalLineageFromExecution = (call,result) => {
  const parentRevisionId=call?.args?.plan?.revision?.id || null;
  if(!parentRevisionId) return null;
  const rejected=result?.status!=='world-ready';
  const revisionContext=result?.pipeline?.state?.artifacts?.revisionContext;
  const acceptanceFindings=result?.pipeline?.state?.artifacts?.acceptanceEvidence?.findings || [];
  const retryFindings=(result?.attempts || []).flatMap((attempt)=>attempt?.retry?.findings || []);
  const evidenceRefs=[
    ...(revisionContext?.findingIds || []),
    ...acceptanceFindings.map((finding)=>finding?.id),
    ...retryFindings.map((finding)=>finding?.id)
  ].filter(Boolean);
  return {
    parentRevisionId,
    ...(rejected?{reason:result?.reason || result?.admission?.reasons?.[0] || 'world-revision'}:{}),
    ...(evidenceRefs.length?{evidenceRefs:[...new Set(evidenceRefs)]}:{})
  };
};

export const worldRevisionRepairFromExecution=(result)=>{
  if(result?.status!=='world-rejected') return null;
  const baseWorldIR=result?.worldIR || result?.pipeline?.state?.artifacts?.worldIR;
  const revisionContext=result?.pipeline?.state?.artifacts?.revisionContext;
  if(!baseWorldIR||!revisionContext||revisionContext.baseRevisionId!==baseWorldIR.revision?.id) return null;
  return {baseWorldIR:structuredClone(baseWorldIR),revisionContext:structuredClone(revisionContext)};
};

const identityScope = (identity) => {
  const separator=identity?.indexOf(':') ?? -1;
  if (separator < 0) return {};
  try { return JSON.parse(identity.slice(separator + 1)); } catch { return {}; }
};

export const recoveryOriginIdentity = (call, unresolvedMutations) => {
  if (!['recoverPickupBlocker','recoverArticulatedBlocker','cleanupRecoveryBlocker'].includes(call.name)) return null;
  const args=call.args || {};
  const matches=[...unresolvedMutations.values()].filter((entry)=>{
    if (entry.tool !== 'approachAndInteract') return false;
    const scope=identityScope(entry.identity);
    return scope.actorId===args.actorId
      && scope.targetId===args.targetId
      && (!args.partName || scope.partName===args.partName);
  });
  return matches.at(-1)?.identity || null;
};

export const recoveryMutationIdentity = (call, recoveryOf) => {
  if (!recoveryOf) return mutationIdentity(call);
  const originScope=identityScope(recoveryOf);
  const args={...(call.args || {})};
  if (args.partName == null && originScope.partName != null) args.partName=originScope.partName;
  return mutationIdentity({...call,args});
};

export const replanInstruction = (outcome) => completesMutation(outcome)
  ? 'World state changed. Replan from the fresh world before any further mutation.'
  : 'This step did not verify completion. Do not advance to a later dependent mutation; diagnose, recover, retry, or report the task incomplete.';

export function annotateResult(result, sequence) {
  if (result && typeof result === 'object' && !Array.isArray(result)) return { ...result, _sequence:sequence };
  return { result, _sequence:sequence };
}
