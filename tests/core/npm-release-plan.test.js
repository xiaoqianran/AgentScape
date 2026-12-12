import { expect, it, vi } from 'vitest';
import { shouldPublish } from '../../dev/npm-release-plan.mjs';

const version = '1.0.0-beta.6';
const before = 'a'.repeat(40);
const args = { event: 'push', ref: 'refs/heads/main', before, version };
it('skips dependency and workflow changes without a version change', () => {
  expect(shouldPublish({ ...args, readPrevious: () => [version, version, version] })).toBe(false);
});
it('releases a coordinated version change', () => {
  const readPrevious = vi.fn(() => Array(3).fill('1.0.0-beta.5'));
  expect(shouldPublish({ ...args, readPrevious })).toBe(true);
  expect(readPrevious).toHaveBeenCalledWith(before);
});
it('allows explicit dispatch and release tags without inspecting push history', () => {
  const readPrevious = vi.fn();
  expect(shouldPublish({ ...args, event: 'workflow_dispatch', readPrevious })).toBe(true);
  expect(shouldPublish({ ...args, ref: 'refs/tags/npm-v' + version, readPrevious })).toBe(true);
  expect(readPrevious).not.toHaveBeenCalled();
});
it('fails closed for missing history or inconsistent old versions', () => {
  expect(() => shouldPublish({ ...args, before: '' })).toThrow('Cannot establish');
  expect(() => shouldPublish({ ...args, readPrevious: () => [version, '1.0.0-beta.5', version] })).toThrow('Previous SDK versions differ');
});
