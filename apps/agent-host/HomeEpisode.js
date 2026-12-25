// A host-side loop, not a world API. The caller binds one actor, world and independent judge.
// Read/write adapters own visibility, delegation, revision checks and the meaning of a receipt.
const statuses = new Set(['applied', 'stale', 'rejected', 'unknown']);

async function untilAbort(signal, call) {
  signal.throwIfAborted();
  // Observe late rejections too. A timed-out write is never assumed to have rolled back.
  let abort;
  const stopped = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try { return await Promise.race([stopped, call()]); }
  finally { signal.removeEventListener('abort', abort); }
}

function choices(view) {
  if (!Number.isSafeInteger(view?.revision) || view.revision < 0 || !Array.isArray(view.actions)) return;
  const index = new Map();
  for (const a of view.actions) {
    if (!a || typeof a.id !== 'string' || !a.id || typeof a.label !== 'string' || index.has(a.id)) return;
    if (a.input === 'text' && a.maxLength !== undefined && (!Number.isSafeInteger(a.maxLength) || a.maxLength < 1)) return;
    index.set(a.id, a);
  }
  return index;
}

/** decide sees only the objective, current public observation and its own prior choices.
 * Returning {done:true} is a request to stop, never a claim that the goal is satisfied.
 * verify is a host-owned read of world state, not a model-supplied test or success receipt.
 */
export async function runHomeEpisode({ objective, observe, decide, act, verify, maxSteps = 24, timeoutMs = 60000, signal: caller }) {
  if (typeof objective !== 'string' || !objective.trim() || [observe, decide, act, verify].some(f => typeof f !== 'function') ||
      !Number.isSafeInteger(maxSteps) || maxSteps < 1 || maxSteps > 128 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600000) throw new TypeError('INVALID_EPISODE_CONFIG');

  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
  const trace = [];
  let verification = null, steps = 0, phase = 'verify';
  const end = (code, status = 'incomplete') => ({status, code, steps, trace, verification});
  const call = (name, fn) => { phase = name; return untilAbort(signal, fn); };
  const check = async () => {
    verification = await call('verify', () => verify({signal}));
    if (typeof verification?.passed !== 'boolean') throw new Error('invalid judge result');
    return verification.passed;
  };

  try {
    if (await check()) return end('GOAL_VERIFIED', 'completed');
    while (steps < maxSteps) {
      const observation = await call('observe', () => observe({signal}));
      const index = choices(observation);
      if (!index) return end('INVALID_OBSERVATION');
      const step = ++steps;
      const decision = await call('decide', () => decide({
        objective, step, observation: structuredClone(observation), history: structuredClone(trace),
        previous: trace.length ? {...trace.at(-1)} : null, signal
      }));
      const keys = Object.keys(decision ?? {});
      if (keys.length === 1 && keys[0] === 'done' && decision.done === true) {
        return await check() ? end('GOAL_VERIFIED', 'completed') : end('GOAL_UNVERIFIED');
      }
      const action = index.get(decision?.actionId);
      // Text is the only parameter. It can be supplied only to a currently offered textbox;
      // never merge policy objects into a command or let the policy supply target IDs.
      const needsText = action?.input === 'text';
      const text = decision?.text;
      if (!action || !keys.includes('actionId') || keys.length !== (needsText ? 2 : 1) ||
          (needsText && (!keys.includes('text') || typeof text !== 'string' || text.length > Math.min(action.maxLength ?? 256,256)))) return end('INVALID_DECISION');
      signal.throwIfAborted();
      const event = {step, revision: observation.revision, actionId: action.id, label: action.label, status: 'unknown'};
      trace.push(event);
      // Record uncertainty before dispatch; no automatic retries after an ambiguous outcome.
      const result = await call('act', () => act({action, expectedRevision: observation.revision, ...(needsText ? {text} : {}), signal}));
      event.status = statuses.has(result?.status) ? result.status : 'unknown';
      if (event.status === 'unknown') return end('ACTION_OUTCOME_UNKNOWN');
      if (await check()) return end('GOAL_VERIFIED', 'completed');
      // Includes stale/rejected (confirmed no write): take a fresh observation and ask anew.
    }
    return end('STEP_LIMIT');
  } catch {
    if (phase === 'act') return end('ACTION_OUTCOME_UNKNOWN');
    if (caller?.aborted) return end('CANCELLED', 'cancelled');
    if (deadline.aborted) return end('DEADLINE_EXCEEDED');
    return end(({observe:'OBSERVE_FAILED', decide:'POLICY_FAILED', verify:'VERIFY_FAILED'})[phase]);
  }
}
