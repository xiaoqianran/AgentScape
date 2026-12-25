// Transport-independent host-side remote workspace adapter.
export function screenWorkspaceProvider(transport) {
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
        ...Object.fromEntries(['text','press'].filter(name=>typeof transport[name]==='function').map(name=>[
          name, (value, guard) => {
            if (!input) throw new Error('Input permission required');
            return transport[name](key, value, guard);
          },
        ])),
        close: () => transport.closeScreen(key),
      };
    } catch (err) { await transport.closeScreen(key); throw err; }
  } };
}
