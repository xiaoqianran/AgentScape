// Bound read-only startup dependencies, including response bodies. Writes
// must never race a timeout that could incorrectly report a failed save.
export async function startupRead(read, timeoutMs, code, signal) {
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  if (signal?.aborted) throw signal.reason;
  signal?.addEventListener('abort', cancel, { once:true });
  const timer = setTimeout(() => controller.abort(Object.assign(new Error(code), { code })), timeoutMs);
  try {
    const interrupted = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once:true });
    });
    return await Promise.race([interrupted, read(controller.signal)]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
