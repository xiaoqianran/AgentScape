const checkViewport = n => Number.isSafeInteger(n) && n > 0 && n <= 4096;

// Server-side host authenticates the user before opening this capability.
// Each handle closes over exactly one provider session; no caller-supplied session ID.
export const validWorkspaceText = value => typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\x00-\x1f\x7f-\x9f]/u.test(value);
const keys = new Set(['Enter','Tab','Backspace','Delete','ArrowLeft','ArrowRight','Home','End','Escape']);
export const validWorkspaceKey = value => keys.has(value);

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
  const inputMethod = (method, valid) => (value, abort) => run(guard => {
    if (!input) throw new Error('Input permission required');
    if (!valid(value)) throw new TypeError('Invalid workspace ' + method);
    return backend[method](value, guard);
  }, abort);
  return Object.freeze({ width, height, close,
    ...(typeof backend.text === 'function' && {text:inputMethod('text', validWorkspaceText)}),
    ...(typeof backend.press === 'function' && {press:inputMethod('press', validWorkspaceKey)}),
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

// Host-only arbiter for one workspace. Never expose the raw input session or this arbiter to an agent.
// A superseded write may already have reached the backend. Drain before dispatching the next write.
export function createWorkspaceControl(session) {
  const lifetime = new AbortController();
  let current, closing, pending = Promise.resolve();
  function take(actor, {ttlMs = 30000, signal} = {}) {
    lifetime.signal.throwIfAborted(); signal?.throwIfAborted();
    if (!['agent','user'].includes(actor) || !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 300000)
      throw new TypeError('Expected agent/user and a lease of 1..300000 ms');
    current?.release();
    const token = new AbortController(), until = performance.now() + ttlMs;
    const guard = signal ? AbortSignal.any([token.signal,signal,lifetime.signal]) : AbortSignal.any([token.signal,lifetime.signal]);
    const release = () => { token.abort(); clearTimeout(timer); if (current === handle) current = null; };
    const check = abort => {
      if (performance.now() >= until) release();
      guard.throwIfAborted(); abort?.throwIfAborted();
    };
    function write(method, value, abort) {
      const run = async () => {
        check(abort);
        if (typeof session[method] !== 'function') throw new Error('Workspace input unsupported');
        await session[method](value, abort ? AbortSignal.any([guard,abort]) : guard);
        check(abort);
      };
      const result = pending.then(run); pending = result.catch(() => {}); return result;
    }
    const timer = setTimeout(release, ttlMs); timer.unref?.();
    const handle = Object.freeze({actor, release, click:(v,s)=>write('click',v,s),
      text:(v,s)=>write('text',v,s), press:(v,s)=>write('press',v,s)});
    current = handle;
    return handle;
  }
  return Object.freeze({width:session.width, height:session.height, async capture(signal) {
      const guard=signal ? AbortSignal.any([lifetime.signal,signal]) : lifetime.signal;
      guard.throwIfAborted();const frame=await session.capture(guard);guard.throwIfAborted();return frame;
    },
    take, close() {
      if (!closing) { lifetime.abort(); current?.release(); closing = Promise.resolve().then(()=>session.close()); }
      return closing;
    }});
}
