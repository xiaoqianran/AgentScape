import { completesMutation } from './AgentExecutionRules.js';

const hasVerifiedChecks=result=>result?.status==='world-accepted' && result.failedCount===0 &&
  Array.isArray(result.checks) && result.checks.length>0 && result.checks.every(check=>check.verified===true);

// A committed edit is not evidence by itself. Independently rechecking every
// declared goal can close a pending commit; failed or still-running actions remain visible.
const remainingMutations=(mutations,goalsVerified)=>[...mutations.values()]
  .filter(entry=>!goalsVerified || entry.outcome?.state!=='committed')
  .map(entry=>structuredClone(entry));

/** Finalize only from observed/verifiable state, never the model's prose alone. */
export function finalizeModelResponse({
  response, step, taskAcceptanceBundle, lastMutation, sceneTaskPlan,
  sceneGoalEvidence, unresolvedMutations, execution, log,
  visualRequired = false, taskSpec = null, coverage = undefined
}) {
  const proposedFinal = response.message || '任务完成。';
  const acceptanceBundle=taskAcceptanceBundle ? structuredClone(taskAcceptanceBundle) : null;
  const acceptanceRequired=acceptanceBundle?.required===true;
  const acceptanceAccepted=!acceptanceRequired || acceptanceBundle?.result?.status==='world-accepted';
  const lastComplete = lastMutation && completesMutation(lastMutation.outcome);
  const sceneGoalsAccepted=!sceneTaskPlan || sceneGoalEvidence?.status==='world-accepted';
  const goalsVerified=sceneTaskPlan ? hasVerifiedChecks(sceneGoalEvidence) && acceptanceAccepted :
    acceptanceRequired && hasVerifiedChecks(acceptanceBundle.result);
  const unresolved=remainingMutations(unresolvedMutations,goalsVerified);
  const observedStatus = sceneTaskPlan ? sceneGoalsAccepted && !unresolved.length && acceptanceAccepted ? 'completed' : 'incomplete'
    : !lastMutation ? 'no-mutation' : (lastComplete || goalsVerified && lastMutation.outcome.state==='committed') && !unresolved.length && acceptanceAccepted ? 'completed' : 'incomplete';
  const visualBlocked = observedStatus === 'completed' && visualRequired;
  const taskStatus = visualBlocked ? 'incomplete' : observedStatus;
  const final = visualBlocked ? '任务未完成：视觉要求需独立评审确认。'
    : !sceneGoalsAccepted ? `任务未完成：${sceneGoalEvidence?.failedCount ?? sceneTaskPlan.criteria.length} 个目标尚未通过当前世界验证。`
    : sceneTaskPlan && unresolved.length ? `任务未完成：仍有 ${unresolved.length} 项操作失败需要处理。`
    : acceptanceRequired && !acceptanceAccepted
    ? `Task incomplete: world acceptance is ${acceptanceBundle?.result?.status || 'missing'}.`
    : observedStatus === 'incomplete' ? `任务未完成：${lastMutation?.tool || '操作'} 尚无足够的完成证据。`
    : proposedFinal;
  if (taskStatus === 'incomplete') {
    const detail = visualBlocked ? 'visual review required'
      : !sceneGoalsAccepted ? `${sceneGoalEvidence?.failedCount || 0} unsatisfied goal(s)` : !acceptanceAccepted ? `world acceptance → ${acceptanceBundle?.result?.status || 'missing'}` : unresolved.length ? `${unresolved.length} unresolved mutation(s)` : `${lastMutation?.tool || 'task'} → ${lastMutation?.outcome.state || 'incomplete'}`;
    log(`sequence: task incomplete · ${detail}`, 'error');
  }
  log(final, 'result');
  return { message:final, steps:step + 1, taskStatus, lastMutation:lastMutation ? structuredClone(lastMutation) : null, unresolvedMutations:unresolved, execution:structuredClone(execution), ...(sceneTaskPlan?{taskPlan:structuredClone(sceneTaskPlan),goalVerification:structuredClone(sceneGoalEvidence)}:{}),...(acceptanceBundle?{acceptanceBundle}:{}), ...(taskSpec?{taskSpec}:{}), ...(coverage?{coverage}:{}), ...(visualBlocked?{termination:'visual-review-required',reason:'VISUAL_REVIEW_REQUIRED'}:{}) };
}

/** Enforce the planning budget without silently dropping unresolved world changes. */
export function finalizePlanningLimit({
  maxSteps, taskAcceptanceBundle, lastMutation, sceneTaskPlan,
  sceneGoalEvidence, unresolvedMutations, execution, log, recordSequence,
  visualRequired = false, taskSpec = null, coverage = undefined
}) {
  const extras = {...(taskSpec?{taskSpec}:{}), ...(coverage?{coverage}:{})};
  const satisfied=sceneTaskPlan && sceneGoalEvidence?.status==='world-accepted' &&
    (!taskAcceptanceBundle?.required || taskAcceptanceBundle.result?.status==='world-accepted');
  const unresolved=remainingMutations(unresolvedMutations,satisfied && hasVerifiedChecks(sceneGoalEvidence));
  const sceneAccepted=satisfied && !unresolved.length;
  if(sceneAccepted && !visualRequired)return {
    message:'任务目标已通过当前世界验证。',steps:maxSteps,taskStatus:'completed',taskPlan:structuredClone(sceneTaskPlan),goalVerification:structuredClone(sceneGoalEvidence),
    lastMutation:lastMutation?structuredClone(lastMutation):null,unresolvedMutations:[],execution:structuredClone(execution),...extras
  };
  if(sceneAccepted && visualRequired)return {
    message:'任务未完成：视觉要求需独立评审确认。',steps:maxSteps,taskStatus:'incomplete',termination:'visual-review-required',reason:'VISUAL_REVIEW_REQUIRED',
    taskPlan:structuredClone(sceneTaskPlan),goalVerification:structuredClone(sceneGoalEvidence),
    lastMutation:lastMutation?structuredClone(lastMutation):null,unresolvedMutations:[],execution:structuredClone(execution),...extras
  };
  if (unresolved.length || sceneTaskPlan) {
    const message = `Task incomplete: planning limit reached with ${unresolved.length} unresolved world mutation(s).`;
    log(`sequence: ${message}`, 'error');
    recordSequence?.({
      planningStep:maxSteps, executed:false, termination:'planning-limit',
      unresolved:unresolved.length,
      lastMutation:lastMutation ? structuredClone(lastMutation) : null
    });
    return {
      message, steps:maxSteps, taskStatus:'incomplete', termination:'planning-limit',
      lastMutation:lastMutation ? structuredClone(lastMutation) : null,
      unresolvedMutations:unresolved, execution:structuredClone(execution),...(sceneTaskPlan?{taskPlan:structuredClone(sceneTaskPlan),goalVerification:structuredClone(sceneGoalEvidence)}:{}),...extras
    };
  }
  throw new Error(`Agent exceeded ${maxSteps} planning steps`);
}
