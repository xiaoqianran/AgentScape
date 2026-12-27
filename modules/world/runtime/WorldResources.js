import { portalDefinitions } from './WorldPortalSystem.js';

export function validateWorldEnvironment(sceneHost,environment) {
  const root=environment?.root;
  if (!(root?.isObject3D || sceneHost.acceptsRoot?.(root)) || !Array.isArray(environment?.colliders)) {
    throw Object.assign(new TypeError('Runtime environment requires a host-compatible root and colliders'),{code:'ENVIRONMENT_INVALID'});
  }
  portalDefinitions(environment);
}

// During an import both the previous and incoming resources can be live.
// Disposal and commit completion race to retire the previous owners.
export function trackRetiredResources(world) {
  const {environment,releaseImportedAssets}=world;
  let finished=false;
  const finish=()=>{
    if (finished) return;
    finished=true;
    unsubscribe();
    if (world.environment !== environment) {
      try { releaseWorldEnvironment(environment); }
      catch (error) { console.warn('Previous environment disposal failed',error); }
    }
    if (world.releaseImportedAssets !== releaseImportedAssets) {
      try { releaseImportedAssets?.(); }
      catch (error) { console.warn('Previous asset loader disposal failed',error); }
    }
  };
  const unsubscribe=world.events.on('world.disposing',finish);
  return finish;
}

// An environment instance is single-use once its ownership is released.
const releasedEnvironments = new WeakSet();

export function releaseWorldEnvironment(environment) {
  if (!environment || typeof environment !== 'object' || releasedEnvironments.has(environment)) return;
  releasedEnvironments.add(environment);
  environment.dispose?.();
}
