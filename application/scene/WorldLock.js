import { WORLD_BLOCK_BYTES, checkHash, hashBytes, worldStorageError } from './WorldStorage.js';

const decoder = new TextDecoder('utf-8', { fatal:true });
const schema = 'agentscape.world-lock';
const maxLockBytes = 16 * 1024 * 1024;
const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const version = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// npm owns dependency resolution and package integrity. Bind its exact delivery
// lock to the existing Merkle root instead of inventing another graph or resolver.
export function createWorldLock(root, packageLock) {
  if (!root || root.kind !== 'world' || typeof root.hash !== 'string' || !Number.isSafeInteger(root.bytes) ||
      root.bytes < 1 || root.bytes > WORLD_BLOCK_BYTES) throw worldStorageError('WORLD_LOCK_ROOT_INVALID');
  checkHash(root.hash);
  if (!(packageLock instanceof Uint8Array) || !packageLock.byteLength || packageLock.byteLength > maxLockBytes)
    throw worldStorageError('WORLD_NPM_LOCK_INVALID');
  let npm;
  try { npm = JSON.parse(decoder.decode(packageLock)); } catch { throw worldStorageError('WORLD_NPM_LOCK_INVALID'); }
  if (![2,3].includes(npm?.lockfileVersion) || !record(npm.packages) || !record(npm.packages['']))
    throw worldStorageError('WORLD_NPM_LOCK_UNSUPPORTED');

  // Human-readable summary, not a second resolver. The digest also binds all
  // transitive/dev/optional entries. Never serialize URLs, local paths or config.
  const app = npm.packages[''];
  const names = new Set();
  for (const deps of [app.dependencies, app.optionalDependencies, app.peerDependencies]) {
    if (deps === undefined) continue;
    if (!record(deps)) throw worldStorageError('WORLD_NPM_LOCK_INVALID');
    for (const name of Object.keys(deps)) names.add(name);
  }
  const direct = [];
  for (const name of [...names].sort()) {
    if (name.length > 214 || !packageName.test(name)) throw worldStorageError('WORLD_NPM_LOCK_INVALID');
    let item = npm.packages['node_modules/' + name];
    if (!item && (Object.hasOwn(app.optionalDependencies ?? {},name) || app.peerDependenciesMeta?.[name]?.optional)) continue;
    if (item?.link && typeof item.resolved === 'string' && Object.hasOwn(npm.packages,item.resolved)) item = npm.packages[item.resolved];
    if (typeof item?.version !== 'string' || item.version.length > 256 || !version.test(item.version))
      throw worldStorageError('WORLD_NPM_LOCK_PACKAGE_INVALID');
    direct.push({name,version:item.version});
  }
  return {schema,version:1,root:{kind:'world',hash:root.hash,bytes:root.bytes},
    npm:{lockfileVersion:npm.lockfileVersion,sha256:hashBytes(packageLock),direct}};
}

export function verifyWorldLock(lock, root, packageLock) {
  if (!record(lock) || lock.schema !== schema || lock.version !== 1)
    throw worldStorageError('WORLD_LOCK_UNSUPPORTED');
  const expected = createWorldLock(root, packageLock);
  if (lock.root?.kind !== expected.root.kind || lock.root.hash !== expected.root.hash || lock.root.bytes !== expected.root.bytes)
    throw worldStorageError('WORLD_LOCK_ROOT_MISMATCH');
  const npm = lock.npm;
  if (!npm || npm.sha256 !== expected.npm.sha256 || npm.lockfileVersion !== expected.npm.lockfileVersion ||
      !Array.isArray(npm.direct) || npm.direct.length !== expected.npm.direct.length ||
      expected.npm.direct.some(({name,version},i) => name !== npm.direct[i]?.name || version !== npm.direct[i]?.version))
    throw worldStorageError('WORLD_LOCK_DEPENDENCIES_MISMATCH');
}
