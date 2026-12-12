/** Explicit ownership only. Borrowed objects should never be registered. */
export function createScope() {
  const stack = [];
  let closed = false;
  function own(resource) {
    if (closed) throw new Error('SCOPE_CLOSED');
    if (typeof resource === 'function') stack.push(resource);
    else if (typeof resource?.dispose === 'function') stack.push(() => resource.dispose());
    else throw new TypeError('DISPOSABLE_REQUIRED');
    return resource;
  }
  function dispose() {
    if (closed) return;
    closed = true;
    const errors = [];
    while (stack.length) {
      try { stack.pop()(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'SCOPE_CLEANUP_FAILED');
  }
  return { own, dispose };
}
