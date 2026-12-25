import { expect, it, vi } from 'vitest';
import { checkedTargets, planRelease, releaseTag, requireForwardVersion } from '../../dev/npm-release-plan.mjs';

const packages = [
  { name: 'agentscape3d', version: '1.1.0' },
  { name: 'agentscape3d-engine', version: '1.1.1' },
  { name: 'agentscape3d-studio', version: '2.0.0-rc.1' }
];
const before = 'a'.repeat(40), args = { packages, event: 'push', ref: 'refs/heads/main', before };

it('selects only bumped packages against each package’s own history', () => {
  const readPrevious = vi.fn((sha, p) => p === packages[1] ? '1.1.0' : p.version);
  expect(planRelease({ ...args, readPrevious })).toEqual([packages[1]]);
  expect(readPrevious.mock.calls.map(x => x[0])).toEqual(Array(3).fill(before));
  expect(planRelease({ ...args, readPrevious: (_, p) => p.version })).toEqual([]);
  expect(planRelease({ ...args, readPrevious: () => '1.0.0' })).toEqual(packages);
});
it('preserves coordinated dispatch and release tag semantics, or selects an explicit single package', () => {
  const release = { ...args, event: 'workflow_dispatch', requested: '1.1.1', readPrevious: vi.fn() };
  expect(planRelease({ ...release, target: 'agentscape3d-engine' })).toEqual([packages[1]]);
  for (const ref of ['refs/heads/main', 'refs/tags/npm-v1.1.1']) {
    const event = ref.startsWith('refs/tags/') ? 'push' : 'workflow_dispatch';
    expect(() => planRelease({ ...release, ref, event })).toThrow('every selected package');
    const group = packages.map(p => ({ ...p, version: '1.1.1' }));
    expect(planRelease({ ...release, ref, event, packages: group })).toEqual(group);
  }
  expect(release.readPrevious).not.toHaveBeenCalled();
});
it('rejects ambiguous history, invalid explicit versions, previews and push overrides', () => {
  for (const sha of ['', '0'.repeat(40)]) expect(() => planRelease({ ...args, before: sha })).toThrow('Cannot establish');
  expect(() => planRelease({ ...args, readPrevious: () => undefined })).toThrow('Unsupported version');
  for (const extra of [{ requested: '0.0.0' }, { target: 'agentscape3d' }])
    expect(() => planRelease({ ...args, ...extra })).toThrow('override');
  expect(() => planRelease({ ...args, event: 'workflow_dispatch' })).toThrow('explicit release version');
  expect(() => planRelease({ ...args, target: 'agentscape3d-runtime' })).toThrow('Unknown release package');
});
it('verifies the job-bound target identities and versions against this checkout', () => {
  const key = 'agentscape3d-engine@1.1.1';
  expect(checkedTargets(packages, JSON.stringify([key]))).toEqual([packages[1]]);
  for (const keys of [[], null, [key, key], [key, 'extra'], ['agentscape3d-engine@1.1.0']])
    expect(() => checkedTargets(packages, JSON.stringify(keys))).toThrow('Invalid release targets');
});
it('derives the existing channel rule independently for each package', () => {
  for (const [v, tag] of [['1.1.0','latest'], ['2.0.0-beta.1','latest'], ['2.0.0-rc.2','rc'], ['0.1.0-alpha.3','alpha']])
    expect(releaseTag(v)).toBe(tag);
  for (const v of ['v1', '0.0.0-development', '1.0.0-beta.01', undefined]) expect(() => releaseTag(v)).toThrow();
});

it('requires protected release refs and rejects backwards bumps including prereleases', () => {
  for (const ref of ['refs/heads/other', 'refs/tags/unrelated']) {
    expect(() => planRelease({ ...args, event:'workflow_dispatch', ref, requested:'1.1.1' })).toThrow('requires main');
  }
  expect(() => planRelease({ ...args, readPrevious:()=>'3.0.0' })).toThrow('downgrade');
  for (const [old,next] of [['1.0.10','1.0.9'], ['1.1.0','1.1.0-rc.9'], ['2.0.0-beta.11','2.0.0-beta.2']])
    expect(() => requireForwardVersion(old,next)).toThrow('downgrade');
  for (const [old,next] of [['1.0.9','1.0.10'], ['1.1.0-alpha.10','1.1.0-beta.1'], ['1.2.0-rc.1','1.2.0']])
    expect(() => requireForwardVersion(old,next)).not.toThrow();
});
