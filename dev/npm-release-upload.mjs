import { setTimeout as delay } from 'node:timers/promises';
import { assertRegistryIntegrity, lookupRegistry } from './npm-release-confirmation.mjs';

const transientCode = /\bnpm (?:error|ERR!) code E(?:429|5\d\d|AI_AGAIN|CONNRESET|TIMEDOUT)\b/i;
function retryableUpload(error) {
  const message = String(error.stderr ?? '');
  return transientCode.test(message) ||
    (/\bTLOG_CREATE_ENTRY_ERROR\b/.test(message) && /\((429|5\d\d)\)/.test(message));
}

export async function publishPackages({ packages, integrities, upload, report, lookup = lookupRegistry, sleep = delay }) {
  async function exists({ name, version }) {
    for (let attempt = 0; ; attempt++) {
      try {
        const record = await lookup(name, version);
        if (record === null) return false;
        assertRegistryIntegrity(name, version, record, integrities[name]);
        return true;
      } catch (error) {
        if (!error.retryable || attempt >= 2) throw error;
        await sleep(2000 * 2 ** attempt);
      }
    }
  }

  // Any collision or unknown registry state during preflight blocks the entire release.
  const existing = await Promise.all(packages.map(exists));
  const failures = [];
  for (const [index, pkg] of packages.entries()) {
    try {
      if (existing[index]) {
        report(pkg, 'existing integrity verified');
        continue;
      }
      for (let attempt = 1; ; attempt++) {
        try {
          await upload(pkg);
          report(pkg, 'publish acknowledged');
          break;
        } catch (error) {
          if (!retryableUpload(error)) throw error;
          const wait = 10000 * 2 ** (attempt - 1);
          report(pkg, 'transient error on attempt ' + attempt + ', checking registry in ' + wait / 1000 + 's');
          await sleep(wait);
          // A lost acknowledgement can hide a successful publish.
          if (await exists(pkg)) {
            report(pkg, 'registry integrity verified after upload error');
            break;
          }
          if (attempt >= 3) throw error;
        }
      }
    } catch (error) {
      report(pkg, 'publish failed');
      console.error(error.stderr?.toString() || error.message);
      failures.push(new Error('Publish failed: ' + pkg.name));
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Incomplete npm release. Rerun failed jobs with the same artifacts.');
}
