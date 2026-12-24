const checkViewport = n => Number.isSafeInteger(n) && n > 0 && n <= 4096;

// Server-side host authenticates the user before opening this capability.
// Each handle closes over exactly one provider session; no caller-supplied session ID.
export async function openWorkspace(provider, { width = 640, height = 360, input = false, signal } = {}) {
  if (![width, height].every(checkViewport) || typeof input !== 'boolean') throw new TypeError('Invalid workspace options');
  signal?.throwIfAborted();
  const backend = await provider.open({ width, height, input, signal });
  const lifetime = new AbortController();
  let closing;
  const close = () => {
    if (!closing) {
      lifetime.abort(); signal?.removeEventListener('abort', onAbort);
      closing = Promise.resolve().then(() => backend.close());
    }
    return closing;
  };
  const onAbort = () => { close().catch(() => {}); };
  if (signal?.aborted) { await close(); signal.throwIfAborted(); }
  signal?.addEventListener('abort', onAbort, { once: true });
  async function run(operation, abort) {
    const guard = abort ? AbortSignal.any([lifetime.signal, abort]) : lifetime.signal;
    guard.throwIfAborted();
    const result = await operation(guard);
    guard.throwIfAborted();
    return result;
  }
  return Object.freeze({ width, height, close,
    capture: abort => run(async guard => {
      const frame = await backend.capture(guard);
      if (!(frame instanceof Blob) || frame.type !== 'image/png' || !frame.size || frame.size > 32*1024*1024)
        throw new TypeError('Expected bounded PNG frame');
      return frame;
    }, abort),
    click: ({ x, y }, abort) => run(guard => {
      if (!input) throw new Error('Input permission required');
      if (![x, y].every(Number.isSafeInteger) || x < 0 || y < 0 || x >= width || y >= height)
        throw new RangeError('Pixel outside workspace');
      return backend.click({ x, y }, guard);
    }, abort),
  });
}
