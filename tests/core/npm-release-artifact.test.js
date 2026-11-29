import { describe, expect, it, vi } from 'vitest';
import { findVerifiedArtifact } from '../../dev/find-npm-release-artifact.mjs';

const repo = 'xiaoqianran/AgentScape';
const sha = 'a'.repeat(40);
const currentRun = '900';
const base = { id: 100, head_sha: sha, status: 'completed', conclusion: 'success',
  repository: { full_name: repo }, head_repository: { full_name: repo }, event: 'push', head_branch: 'main' };
const artifact = { id: 101, name: 'npm-release-' + sha, expired: false,
  size_in_bytes: 100, workflow_run: { head_sha: sha } };
const gate = { name: 'npm release gate', status: 'completed', conclusion: 'success' };

function fixtures({ ci = [], releases = [], artifacts = {}, jobs = {} } = {}) {
  return vi.fn(async path => {
    if (path.includes('/workflows/agentscape-check.yml/runs?')) return { workflow_runs: ci };
    if (path.includes('/workflows/publish-npm.yml/runs?')) return { workflow_runs: releases };
    const run = Number(path.match(/\/runs\/(\d+)\//)?.[1]);
    if (path.includes('/artifacts?')) return { artifacts: artifacts[run] || [] };
    if (path.includes('/jobs?')) return { jobs: jobs[run] || [] };
    throw new Error('Unexpected API path: ' + path);
  });
}

describe('trusted same-commit release artifact reuse', () => {
  const find = get => findVerifiedArtifact({ get, repo, sha, currentRun });

  it('reuses an immutable artifact after the same-commit SDK gate succeeds', async () => {
    const get = fixtures({ ci: [base], artifacts: { 100: [artifact] }, jobs: { 100: [gate] } });
    await expect(find(get)).resolves.toEqual({ runId: '100', artifactId: '101', source: 'agentscape-check.yml' });
    expect(get).toHaveBeenCalledTimes(4);
    expect(get.mock.calls[0][0]).toContain('head_sha=' + sha);
  });

  it('does not wait for unrelated browser acceptance after a successful SDK gate', async () => {
    for (const state of [
      { status: 'in_progress', conclusion: null },
      { status: 'completed', conclusion: 'failure' }
    ]) {
      const get = fixtures({ ci: [{ ...base, ...state }], artifacts: { 100: [artifact] },
        jobs: { 100: [gate, { name: 'Studio browser acceptance (fixed protocol) (3)', ...state }] } });
      await expect(find(get)).resolves.toEqual({ runId: '100', artifactId: '101', source: 'agentscape-check.yml' });
    }
  });

  it('never reuses a main artifact until its independent release gate has succeeded', async () => {
    for (const jobs of [[], [{ ...gate, status: 'in_progress', conclusion: null }],
      [{ ...gate, conclusion: 'failure' }], [{ ...gate, conclusion: 'skipped' }]]) {
      const get = fixtures({ ci: [{ ...base, status: 'in_progress', conclusion: null }],
        artifacts: { 100: [artifact] }, jobs: { 100: jobs } });
      await expect(find(get)).resolves.toBeNull();
      expect(get.mock.calls.some(([path]) => path.includes('/artifacts?'))).toBe(false);
    }
  });

  it('never trusts a failed SDK gate, forked, wrong-commit, expired or current-run artifact', async () => {
    const candidates = [
      { ...base, id: 101, conclusion: 'failure' },
      { ...base, id: 102, head_repository: { full_name: 'fork/AgentScape' } },
      { ...base, id: 103, head_sha: 'b'.repeat(40) },
      { ...base, id: Number(currentRun) },
      { ...base, id: 104, event: 'pull_request' },
      { ...base, id: 105, head_branch: 'feature' },
      { ...base, id: 106 },
      { ...base, id: 107 }
    ];
    const get = fixtures({ ci: candidates, artifacts: {
      106: [{ ...artifact, expired: true }],
      107: [{ ...artifact, workflow_run: { head_sha: 'b'.repeat(40) } }]
    }, jobs: { 101: [{ ...gate, conclusion: 'failure' }], 106: [gate], 107: [gate] } });
    await expect(find(get)).resolves.toBeNull();
    expect(get.mock.calls.filter(([p]) => p.includes('/artifacts?'))).toHaveLength(2);
  });

  it('can reuse a prior successful verify job even when publication failed', async () => {
    const run = { ...base, id: 200, event: 'workflow_dispatch', conclusion: 'failure' };
    const get = fixtures({ releases: [run], artifacts: { 200: [artifact] },
      jobs: { 200: [{ name: 'verify', conclusion: 'success' }, { name: 'publish', conclusion: 'failure' }] } });
    await expect(find(get)).resolves.toEqual({ runId: '200', artifactId: '101', source: 'publish-npm.yml' });
  });

  it('prefers the previous release bytes to an independently packed CI artifact', async () => {
    const release = { ...base, id: 200, event: 'workflow_dispatch', conclusion: 'failure' };
    const get = fixtures({ ci: [base], releases: [release],
      artifacts: { 100: [artifact], 200: [{ ...artifact, id: 201 }] },
      jobs: { 100: [gate], 200: [{ name: 'verify', conclusion: 'success' }] } });
    await expect(find(get)).resolves.toEqual({ runId: '200', artifactId: '201', source: 'publish-npm.yml' });
    expect(get.mock.calls.some(([path]) => path.includes('/workflows/agentscape-check.yml/'))).toBe(false);
  });

  it('does not reuse unverified, missing or empty release artifacts', async () => {
    const releases = [200, 201, 202].map(id => ({ ...base, id, event: 'workflow_dispatch' }));
    const get = fixtures({ releases, artifacts: {
      200: [artifact], 201: [{ ...artifact, size_in_bytes: 0 }], 202: [{ ...artifact, name: 'unrelated' }]
    }, jobs: { 200: [{ name: 'verify', conclusion: 'failure' }],
      201: [{ name: 'verify', conclusion: 'success' }], 202: [{ name: 'verify', conclusion: 'success' }] } });
    await expect(find(get)).resolves.toBeNull();
  });
});
