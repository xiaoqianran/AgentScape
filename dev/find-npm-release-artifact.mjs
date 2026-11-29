import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function findVerifiedArtifact({ get, repo, sha, currentRun }) {
  const artifactName = 'npm-release-' + sha;
  const base = '/repos/' + repo + '/actions';
  // Prefer the original release build for a partial-publication retry; CI may
  // have packed different bytes on another supported Node/npm version.
  // Main CI is eligible after the independent SDK release gate succeeds.
  // Browser acceptance stays mandatory for its own CI result, not SDK publication.
  for (const source of [
    { file: 'publish-npm.yml', status: 'completed', mainCI: false },
    { file: 'agentscape-check.yml', mainCI: true }
  ]) {
    const query = new URLSearchParams({ head_sha: sha, per_page: '20' });
    if (source.status) query.set('status', source.status);
    if (source.mainCI) { query.set('branch', 'main'); query.set('event', 'push'); }
    const { workflow_runs: runs } = await get(base + '/workflows/' + source.file + '/runs?' + query);
    for (const run of runs) {
      if (String(run.id) === String(currentRun) || run.head_sha !== sha ||
          run.repository?.full_name !== repo || run.head_repository?.full_name !== repo) continue;
      if (source.mainCI) {
        if (!['in_progress', 'completed'].includes(run.status) || run.event !== 'push' || run.head_branch !== 'main') continue;
        const { jobs } = await get(base + '/runs/' + run.id + '/jobs?filter=latest&per_page=100');
        if (!jobs.some(job => job.name === 'npm release gate' && job.status === 'completed' && job.conclusion === 'success')) continue;
      } else {
        if (run.status !== 'completed' || !['workflow_dispatch', 'push'].includes(run.event)) continue;
        const { jobs } = await get(base + '/runs/' + run.id + '/jobs?filter=latest&per_page=100');
        if (!jobs.some(job => job.name === 'verify' && job.conclusion === 'success')) continue;
      }
      const { artifacts } = await get(base + '/runs/' + run.id + '/artifacts?name=' + artifactName + '&per_page=10');
      const artifact = artifacts.find(item => item.name === artifactName && !item.expired && item.size_in_bytes > 0 &&
        Number.isSafeInteger(item.id) && (!item.workflow_run || item.workflow_run.head_sha === sha));
      if (artifact) return { runId: String(run.id), artifactId: String(artifact.id), source: source.file };
    }
  }
  return null;
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY, sha = process.env.GITHUB_SHA;
  const token = process.env.GH_TOKEN, currentRun = process.env.GITHUB_RUN_ID;
  if (repo !== 'xiaoqianran/AgentScape' || !/^[a-f0-9]{40}$/.test(sha ?? '') || !token)
    throw new Error('Verified artifact lookup requires the official repository and commit');
  const get = async path => {
    const response = await fetch('https://api.github.com' + path, {
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' }
    });
    if (!response.ok) throw new Error('GitHub artifact lookup HTTP ' + response.status);
    return response.json();
  };
  let found;
  try { found = await findVerifiedArtifact({ get, repo, sha, currentRun }); }
  catch (error) { console.warn('Artifact lookup unavailable; running full release verification:', error.message); }
  if (!found) { console.log('No eligible verified artifact for this commit; build and verify normally.'); return; }
  console.log('Reuse verified release artifact:', found.source, found.runId, found.artifactId);
  appendFileSync(process.env.GITHUB_OUTPUT, 'run_id=' + found.runId + '\nartifact_id=' + found.artifactId + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
