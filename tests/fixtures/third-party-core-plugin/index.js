// An independently installable fixture: only public interfaces, never src/ paths.
export function indicator(object, load) {
  let ready;
  return {
    manifest: { id: 'example.indicator', version: '1.0.0', apiVersion: 1,
      requires: { core: '^1.0.0' }, provides: ['indicator.read'] },
    get ready() { return ready; },
    install(world, _, scope) {
      let label = 'loading';
      scope.defer(world.register(object, { id: 'lamp', read: () => label }));
      scope.defer(world.registerAction(object, 'read', () => label));
      ready = load(scope.signal).then(result => {
        scope.signal.throwIfAborted();
        label = result;
      });
      // A caller may uninstall without awaiting readiness.
      ready.catch(() => {});
    }
  };
}
