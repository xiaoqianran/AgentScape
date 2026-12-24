// Host-side adapter for a separately deployed and authenticated Modal application.
// The deployment is responsible for owner checks, deadlines, quotas and idle expiry.
// No credentials, SDK, arbitrary URLs, shell, or paid invocation in this package.
export function modalWorkspaceProvider(transport) {
  for (const key of ['createScreen','readFrame','click','closeScreen'])
    if (typeof transport?.[key] !== 'function') throw new TypeError('Missing transport method: '+key);
  return { async open({width,height,input,signal}) {
    const key = await transport.createScreen({width,height,input}, signal);
    if (typeof key !== 'string' || !key.trim()) throw new TypeError('Missing remote session');
    try {
      signal?.throwIfAborted();
      return {
        capture: guard => transport.readFrame(key, guard),
        click: (pixel, guard) => {
          if (!input) throw new Error('Input permission required');
          return transport.click(key, pixel, guard);
        },
        close: () => transport.closeScreen(key),
      };
    } catch (err) { await transport.closeScreen(key); throw err; }
  } };
}
