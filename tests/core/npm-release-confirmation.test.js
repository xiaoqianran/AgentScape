import { describe, expect, it, vi } from 'vitest';
import { confirmPublished } from '../../dev/npm-release-confirmation.mjs';

describe('npm release registry confirmation', () => {
  const version = '1.0.0-beta.3';
  const name = 'agentscape3d';
  const tag = 'beta';
  it('accepts propagation delayed beyond the previous 30-second window', async () => {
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
