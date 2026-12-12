import { afterEach, expect, it, vi } from 'vitest';
import { publishPackages } from '../../dev/npm-release-upload.mjs';
import { confirmPublished } from '../../dev/npm-release-confirmation.mjs';

const version = '1.0.0-beta.5';
const packages = ['core', 'engine', 'studio'].map(name => ({ name, version }));
const record = { version, dist: { integrity: 'sha512-test' } };
const tlog = new Error('publish failed');
tlog.stderr = 'npm error code TLOG_CREATE_ENTRY_ERROR\nnpm error cause (500) unexpected result from transparency log';
function setup() {
  return {
    packages, integrities: Object.fromEntries(packages.map(p => [p.name, record.dist.integrity])),
    lookup: vi.fn(async name => name === 'core' ? record : null),
    upload: vi.fn(), report: vi.fn(), sleep: vi.fn()
  };
}
afterEach(() => vi.restoreAllMocks());

it('skips verified packages and retries a transient transparency log failure', async () => {
  const args = setup();
  args.upload.mockRejectedValueOnce(tlog);
  await publishPackages(args);
  expect(args.upload.mock.calls.map(([p]) => p.name)).toEqual(['engine', 'engine', 'studio']);
  expect(args.sleep).toHaveBeenCalledWith(10000);
});

it('recognizes an upload whose acknowledgement was lost', async () => {
  const args = setup();
  args.upload.mockImplementationOnce(() => {
    args.lookup.mockResolvedValueOnce(record);
    throw tlog;
  });
  await publishPackages(args);
  expect(args.upload.mock.calls.map(([p]) => p.name)).toEqual(['engine', 'studio']);
});

it.each([ [tlog, [10000, 20000, 40000]], [{ stderr: 'npm error code E403' }, []] ])(
  'continues to Studio but fails the release after %s', async (error, waits) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const args = setup();
    args.upload.mockImplementation(p => { if (p.name === 'engine') throw error; });
    await expect(publishPackages(args)).rejects.toThrow('Incomplete npm release');
    expect(args.sleep.mock.calls.flat()).toEqual(waits);
    expect(args.upload).toHaveBeenLastCalledWith(packages[2]);
  });

it('blocks all uploads on a preflight collision', async () => {
  const args = setup();
  args.lookup.mockResolvedValueOnce(null).mockResolvedValueOnce({ version });
  await expect(publishPackages(args)).rejects.toThrow('Registry artifact mismatch');
  expect(args.upload).not.toHaveBeenCalled();
});

it('does not reupload when a registry recheck is unavailable', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const args = setup();
  args.upload.mockImplementationOnce(() => {
    args.lookup.mockRejectedValue(Object.assign(new Error('503'), { retryable: true }));
    throw tlog;
  });
  await expect(publishPackages(args)).rejects.toThrow('Incomplete npm release');
  expect(args.upload.mock.calls.map(([p]) => p.name)).toEqual(['engine', 'studio']);
});

it('allows a 12 minute registry delay with the default confirmation budget', async () => {
  let time = 0;
  await confirmPublished({ ...packages[1], tag: 'latest', integrity: record.dist.integrity,
    now: () => time, sleep: async ms => { time += ms; },
    lookup: async () => time >= 720000 ? record : null });
  expect(time).toBe(720000);
});
