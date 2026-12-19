const PLAN_KINDS = new Set(['object-exists','interaction-verified','relation-exists','state-equals']);
const MAX_CRITERIA = 32;
const code = value => typeof value === 'string' && /^[A-Z_]{3,80}$/.test(value) ? value : null;

function unresolved(reason, spec = null) {
  const reasonCode = code(reason) || 'TASK_SPEC_REVIEW_REQUIRED';
  return {
    status: 'unresolved-user-requirements',
    coverage: 'unresolved-user-requirements',
    reason: reasonCode,
    criteria: [],
    dependencies: {},
    ...(spec?.id ? { specId: spec.id } : {})
  };
}

/** Bind a Host-owned TaskSpec to the immutable Scene task plan contract. */
export function bindTaskSpec(spec) {
  if (!spec || typeof spec !== 'object' || spec.schema !== 'agentscape.task-spec' || spec.schemaVersion !== 1)
    return unresolved('TASK_SPEC_INVALID');
  if (spec.status !== 'ready') return unresolved(spec.reason || 'TASK_SPEC_REVIEW_REQUIRED', spec);
  if (!Array.isArray(spec.requiredChecks) || !spec.requiredChecks.length)
    return unresolved('TASK_SPEC_CRITERIA_MISSING', spec);
  if (spec.requiredChecks.length > MAX_CRITERIA)
    return unresolved('TASK_CRITERIA_LIMIT', spec);
  const ids = new Set();
  for (const criterion of spec.requiredChecks) {
    if (!criterion || typeof criterion !== 'object' || typeof criterion.id !== 'string' || !criterion.id.trim())
      return unresolved('TASK_SPEC_CRITERIA_INVALID', spec);
    if (ids.has(criterion.id)) return unresolved('TASK_SPEC_CRITERIA_DUPLICATE', spec);
    ids.add(criterion.id);
    if (!PLAN_KINDS.has(criterion.kind)) return unresolved('TASK_SPEC_CRITERIA_UNSUPPORTED', spec);
  }
  return {
    status: 'ready',
    coverage: 'user-derived-checks',
    reason: null,
    criteria: structuredClone(spec.requiredChecks),
    dependencies: {},
    specId: spec.id || null,
    visualRequired: spec.visual?.required === true
  };
}
