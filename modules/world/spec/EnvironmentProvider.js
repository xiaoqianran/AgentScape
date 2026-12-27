import * as z from 'zod/v4';

export const ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION=3;

// A version and digest name the installed provider; neither is executable code.
const providerId=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const version=z.int().positive();
const sha256=z.string().regex(/^[a-f0-9]{64}$/);
export const environmentProviderSchema=z.strictObject({plugin:providerId,version,sha256});
export const environmentDependencySchema=z.union([
  z.strictObject({plugin:z.string().min(1),version:z.literal(1)}),
  environmentProviderSchema
]);
export const projectEnvironmentProviderSchema=z.strictObject({type:z.literal('provider'),id:providerId,version,sha256});

export function projectEnvironmentDependency(environment){
  return environment.type==='provider'
    ? {plugin:environment.id,version:environment.version,sha256:environment.sha256}
    : {plugin:environment.id,version:1};
}

export function sameEnvironmentProvider(a,b){
  return a==null&&b==null||Boolean(a&&b&&a.plugin===b.plugin&&a.version===b.version&&a.sha256===b.sha256);
}
