// Internal shared utilities. No dependency on Three.js or other SDK packages.
export function observeResult(value, onError = () => {}) {
  if (typeof value?.then !== 'function') return false;
  Promise.resolve(value).catch(onError);
  return true;
}

export function requireSync(value, message) {
  if (observeResult(value)) throw new TypeError(message);
  return value;
}

export function runCleanups(cleanups, run = cleanup => requireSync(cleanup(), 'CLEANUP_MUST_BE_SYNCHRONOUS')) {
  const errors = [];
  for (const cleanup of cleanups) {
    try { run(cleanup); } catch (error) { errors.push(error); }
  }
  return errors;
}
