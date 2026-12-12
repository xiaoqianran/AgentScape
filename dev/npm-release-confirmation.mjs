import { setTimeout as delay } from 'node:timers/promises';

const registry = 'https://registry.npmjs.org/';

export async function lookupRegistry(name, selector, { fetchImpl = globalThis.fetch } = {}) {
  const encoded = encodeURIComponent(name);
  const isTag = ['alpha', 'beta', 'rc', 'latest'].includes(selector);
  const path = isTag ? '-/package/' + encoded + '/dist-tags' : encoded + '/' + encodeURIComponent(selector);
  let response;
  try {
    response = await fetchImpl(registry + path, {
      signal: AbortSignal.timeout(8000), cache: 'no-store', headers: { 'cache-control': 'no-cache' }
    });
  } catch (cause) {
    throw Object.assign(new Error('Registry lookup failed: ' + name, { cause }), { retryable: true });
  }
  if (response.status === 404) return null;
  if (!response.ok) throw Object.assign(new Error('Registry lookup failed: ' + name + ' HTTP ' + response.status),
    { retryable: response.status === 429 || response.status >= 500 });
  const data = await response.json();
  return isTag ? { version: data[selector] ?? null } : data;
}

// Existing versions are immutable. Never mix artifacts from different builds.
export function assertRegistryIntegrity(name, version, record, expectedIntegrity) {
  if (record?.version !== version || record?.dist?.integrity !== expectedIntegrity)
    throw new Error('Registry artifact mismatch: ' + name + '@' + version + '; use the original artifact or a new version');
}

// Public visibility is a separate, bounded check; never retry a package upload here.
export async function confirmPublished({ name, version, tag, integrity, lookup = lookupRegistry,
  attempts = 61, intervalMs = 15000, maxWaitMs = 900000, sleep = delay, now = Date.now }) {
  const deadline = now() + maxWaitMs;
  let observed = null, exactVisible = false;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const [exact, tagged] = await Promise.all([lookup(name, version), lookup(name, tag)]);
      exactVisible = exact?.version === version;
      observed = tagged?.version ?? null;
      if (exact && integrity) assertRegistryIntegrity(name, version, exact, integrity);
      if (exactVisible && observed === version) return;
    } catch (error) {
      if (!error.retryable) throw error;
    }
    const remaining = deadline - now();
    if (attempt + 1 >= attempts || remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
    if (now() >= deadline) break;
  }
  throw new Error('Registry confirmation pending: ' + name + '@' + version +
    ' (exact version: ' + (exactVisible ? 'visible' : 'not visible') +
    ', expected ' + tag + ', observed ' + (observed ?? 'not visible') + ')');
}
