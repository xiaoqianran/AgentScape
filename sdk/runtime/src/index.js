import {createHeadlessAssets} from '../../../modules/asset/loading/HeadlessAssets.js';
import { headlessHost, createBlankHeadlessWorld } from '../../../modules/world/runtime/HeadlessHost.js';
import { WorldRuntimeKernel } from '../../../modules/world/runtime/WorldRuntimeKernel.js';
import { PhysicsSystem } from '../../../modules/world/runtime/systems/PhysicsSystem.js';
import { TransformPhysicsBackend } from '../../../modules/physics/PhysicsBackend.js';
import { NavigationBackend } from '../../../modules/navigation/NavigationBackend.js';

class NoNavigation extends NavigationBackend {
  constructor() { super('none'); this.unavailableReason='NAVIGATION_PROVIDER_REQUIRED'; }
}

const physicsMethods = ['profile','init','addEnvironment','addObject','removeObject','syncTransform','step','resetWorld','captureState','restoreState','dispose'];
const navigationMethods = ['profile','hasCapability','isReady','build','queryPath','clear','dispose'];

function checkedFactory(name, factory, methods) {
  if (typeof factory !== 'function') throw new TypeError(name+' must be a function');
  return () => {
    const adapter = factory();
    const missing = methods.filter(method => typeof adapter?.[method] !== 'function');
    if (!missing.length) return adapter;
    const error = new TypeError(name+' returned an invalid adapter; missing: '+missing.join(', '));
    error.code = 'RUNTIME_PROVIDER_INVALID';
    // A factory transfers ownership; the kernel never receives rejected products.
    try { adapter?.dispose?.(); } catch (cause) { error.cause = cause; }
    throw error;
  };
}

// No renderer, RAF, transports, solver or compiler is constructed implicitly.
// The caller owns the world; a supplied asset module remains caller-owned.
export function createHeadlessWorld({
  assetModule, environmentFactory = createBlankHeadlessWorld, sceneHost = headlessHost,
  physicsFactory = () => new PhysicsSystem({ backend:new TransformPhysicsBackend() }),
  navigationBackendFactory = () => new NoNavigation(), ...options
} = {}) {
  const assets = assetModule ?? createHeadlessAssets();
  return new WorldRuntimeKernel({ ...options, sceneHost, assetModule:assets, environmentFactory,
      physicsFactory:checkedFactory('physicsFactory', physicsFactory, physicsMethods),
      navigationBackendFactory:checkedFactory('navigationBackendFactory', navigationBackendFactory, navigationMethods)
  });
}

export { getWorldScheduler } from './world-scheduler.js';
