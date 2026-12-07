// An environment instance is single-use once its ownership is released.
const releasedEnvironments = new WeakSet();

export function releaseWorldEnvironment(environment) {
  if (!environment || typeof environment !== 'object' || releasedEnvironments.has(environment)) return;
  releasedEnvironments.add(environment);
  environment.dispose?.();
}
