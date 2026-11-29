import { describe, expect, it, vi } from 'vitest';
import { assertRegistryIntegrity, confirmPublished, lookupRegistry } from '../../dev/npm-release-confirmation.mjs';

describe('npm release registry confirmation', () => {
  const version = '1.0.0-beta.3';
  const name = 'agentscape3d';
  const tag = 'beta';
  it('accepts delayed propagation within the configured confirmation window', async () => {
    let round = 0;
    const sleep = vi.fn(async () => { round++; });
    const lookup = async (_, selector) => selector === version
      ? (round >= 3 ? { version } : null)
      : { version: round >= 8 ? version : '1.0.0-beta.2' };
    await expect(confirmPublished({ name, version, tag, lookup, sleep, attempts: 12 })).resolves.toBeUndefined();
    expect(sleep).toHaveBeenCalledTimes(8);
  });
  it('never accepts a mismatched tag or an absent exact version', async () => {
    const sleep = vi.fn(async () => {});
    await expect(confirmPublished({ name, version, tag, sleep, attempts: 3,
      lookup: async (_, selector) => selector === tag ? { version } : null
    })).rejects.toThrow('Registry confirmation pending');
    expect(sleep).toHaveBeenCalledTimes(2);
  });
  it('retries only transient lookup errors and fails closed on permanent errors', async () => {
    const sleep = vi.fn(async () => {});
    const lookup = vi.fn().mockRejectedValueOnce(Object.assign(new Error('503'), { retryable: true })).mockResolvedValue({ version });
    await expect(confirmPublished({ name, version, tag, lookup, sleep })).resolves.toBeUndefined();
    expect(sleep).toHaveBeenCalledTimes(1);
    await expect(confirmPublished({ name, version, tag, lookup: async () => { throw new Error('403'); }, sleep })).rejects.toThrow('403');
    expect(sleep).toHaveBeenCalledTimes(1);
  });
});

// Use an injected clock so a slow registry cannot extend the confirmation deadline.
it('bounds total confirmation time even when attempts remain', async () => {
  let time = 0;
  const lookup = vi.fn(async () => null);
  const sleep = vi.fn(async ms => { time += ms; });
  await expect(confirmPublished({ name: 'agentscape3d', version: '1.0.0-beta.3', tag: 'beta',
    lookup, sleep, now: () => time, maxWaitMs: 6000, intervalMs: 5000
  })).rejects.toThrow('Registry confirmation pending');
  expect(time).toBe(6000);
  expect(lookup).toHaveBeenCalledTimes(4);
});


describe('official npm registry and immutable artifact verification', () => {
  const name = 'agentscape3d-studio';
  const version = '1.0.0-beta.3';
  const integrity = 'sha512-fixture';
  const tag = 'beta';

  it('reads the dedicated dist-tags endpoint independently of exact-version metadata', async () => {
    const fetchImpl = vi.fn(async url => ({
      ok: true, status: 200, json: async () => url.endsWith('/dist-tags') ? { beta: version, latest: '1.0.0-beta.2' }
        : { version, dist: { integrity } }
    }));
    await expect(lookupRegistry(name, tag, { fetchImpl })).resolves.toEqual({ version });
    await expect(lookupRegistry(name, version, { fetchImpl })).resolves.toEqual({ version, dist: { integrity } });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      'https://registry.npmjs.org/-/package/' + name + '/dist-tags',
      'https://registry.npmjs.org/' + name + '/' + version
    ]);
  });

  it('distinguishes absent versions from forbidden and transient network responses', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce({ status: 404, ok: false })
      .mockResolvedValueOnce({ status: 403, ok: false })
      .mockResolvedValueOnce({ status: 503, ok: false })
      .mockRejectedValueOnce(new Error('offline'));
    await expect(lookupRegistry(name, version, { fetchImpl })).resolves.toBeNull();
    await expect(lookupRegistry(name, version, { fetchImpl })).rejects.toMatchObject({ retryable: false });
    await expect(lookupRegistry(name, version, { fetchImpl })).rejects.toMatchObject({ retryable: true });
    await expect(lookupRegistry(name, version, { fetchImpl })).rejects.toMatchObject({ retryable: true });
  });

  it('rejects immutable version collisions before accepting any confirmation', async () => {
    const exact = { version, dist: { integrity } };
    expect(() => assertRegistryIntegrity(name, version, exact, integrity)).not.toThrow();
    expect(() => assertRegistryIntegrity(name, version, exact, 'sha512-different')).toThrow('Registry artifact mismatch');
    await expect(confirmPublished({ name, version, tag, integrity,
      lookup: async (_, selector) => selector === tag ? { version } : { version, dist: { integrity: 'sha512-different' } }
    })).rejects.toThrow('Registry artifact mismatch');
  });
});
