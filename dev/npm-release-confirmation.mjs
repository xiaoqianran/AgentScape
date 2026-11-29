import { setTimeout as delay } from 'node:timers/promises';

// Registry replication is independent of the successful publish receipt.
// Never turn a temporary lookup failure into a second upload.
export async function confirmPublished({ name, version, tag, lookup, attempts = 36, intervalMs = 5000, maxWaitMs = 180000, sleep = delay, now = Date.now }) {
  const deadline = now() + maxWaitMs;
  let observed = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const [exact, tagged] = await Promise.all([lookup(name, version), lookup(name, tag)]);
      observed = tagged?.version ?? null;
      if (exact?.version === version && observed === version) return;
    } catch (error) {
      if (!error.retryable) throw error;
    }
    const remaining = deadline - now();
    if (attempt + 1 >= attempts || remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
    if (now() >= deadline) break;
  }
  throw new Error('Registry confirmation pending: ' + name + '@' + version + ' (expected ' + tag + ', observed ' + (observed ?? 'not visible') + ')');
}
