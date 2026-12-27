import { portalDefinitions } from './WorldPortalSystem.js';
import {environmentProviderSchema,sameEnvironmentProvider} from '../spec/EnvironmentProvider.js';

// Instance provenance, not a second provider registry or serialized factory.
const environmentProviders=new WeakMap();
const providerRoots=new WeakSet();
const providerError=code=>Object.assign(new Error(code),{code});
export function environmentProviderOf(environment){
  return environment&&environmentProviders.get(environment);
}
export function environmentProviderInstanceUsed(environment){return environmentProviders.has(environment)||providerRoots.has(environment?.root);}
export function bindEnvironmentProvider(environment,descriptor){
  const checked=environmentProviderSchema.parse(descriptor);
  if(environment?.id!==checked.plugin)throw providerError('WORLD_PLUGIN_ID_MISMATCH');
  if(environmentProviderInstanceUsed(environment))throw providerError('WORLD_PLUGIN_INSTANCE_REUSED');
  if(['snapshot','restore','validateSnapshot'].some(key=>environment[key]!==undefined)&&
    ['snapshot','restore','validateSnapshot'].some(key=>typeof environment[key]!=='function'))
    throw providerError('WORLD_PLUGIN_STATE_CONTRACT_INVALID');
  if(!environment.root||typeof environment.root!=='object')throw providerError('ENVIRONMENT_INVALID');
  providerRoots.add(environment.root);
  environmentProviders.set(environment,Object.freeze(checked));
}
export function assertEnvironmentProviderSnapshot(environment,metadata){
  const provider=environmentProviderOf(environment);
  if(!sameEnvironmentProvider(provider,metadata?.environmentProvider))throw providerError('WORLD_ENVIRONMENT_MISMATCH');
  if(provider&&typeof environment.snapshot==='function'&&metadata?.environmentState===undefined)
    throw providerError('WORLD_PLUGIN_STATE_MISSING');
  if(provider&&metadata?.environmentState!==undefined){
    if(typeof environment.restore!=='function'||typeof environment.validateSnapshot!=='function')
      throw providerError('WORLD_PLUGIN_STATE_CONTRACT_INVALID');
    environment.validateSnapshot(metadata.environmentState);
  }
}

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
