/** Opt-in bridge from the lightweight semantic world to the native engine. */
export function physics(options) {
  if (!options?.camera || !options.renderer) throw new TypeError('NATIVE_BINDING_INVALID');
  let ready, active = false, installed = false, engine;
  return {
    get ready() {
      if (!ready) throw new Error('PHYSICS_PLUGIN_NOT_INSTALLED');
      return ready;
    },
    install(world) {
      if (installed) throw new Error('PHYSICS_PLUGIN_ALREADY_INSTALLED');
      installed = active = true;
      ready = (async () => {
        const { attach } = await import('./index.js');
        if (!active) throw new Error('PHYSICS_PLUGIN_CANCELLED');
        const result = await attach(world.scene, {...options, semanticWorld:world});
        if (!active) {
          result.dispose();
          throw new Error('PHYSICS_PLUGIN_CANCELLED');
        }
        engine = result;
        return result;
      })();
      // Consumers can await ready; early uninstall must not cause an unhandled rejection.
      ready.catch(() => {});
      return () => {
        active = false;
        engine?.dispose();
        engine = undefined;
      };
    }
  };
}
