// Compare the same existing Observatory API harness on two clean installs on one runner.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';

const [mode, baseDir, headDir] = process.argv.slice(2);
if (!['detect','compare','baseline'].includes(mode) || !baseDir || !headDir)
  throw Error('Usage: node dev/check-physics-upgrade.mjs detect|compare|baseline <base> <candidate>');
const lock = dir => JSON.parse(readFileSync(join(dir,'package-lock.json'))).packages;
const versions = [lock(baseDir), lock(headDir)];
const providerRange = (dir,id,pkg) => {
  const path = join(dir,'sdk/providers',id,'package.json');
  // The parent commit may predate the separated provider.
  return existsSync(path) ? JSON.parse(readFileSync(path,'utf8')).dependencies?.[pkg] : undefined;
};
const solvers = [['rapier','@dimforge/rapier3d-compat'],['jolt','jolt-physics']].filter(([id,pkg]) => {
  const [a,b] = versions.map(v => v['node_modules/'+pkg]);
  return mode === 'baseline' || a?.version !== b?.version || a?.integrity !== b?.integrity ||
    providerRange(baseDir,id,pkg) !== providerRange(headDir,id,pkg);
});
if (mode === 'detect') {
  const output = 'changed='+Boolean(solvers.length);
  console.log(output);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,output+'\n');
} else {
  const median = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
  for (const [id,pkg] of solvers) {
    const samples = [[],[]];
    // Alternate order; fresh process and scene each run. Excludes npm install, WASM init and process startup.
    for (let i=0;i<5;i++) for (const n of i%2 ? [1,0] : [0,1]) {
      const dir = n ? headDir : baseDir;
      const report = JSON.parse(execFileSync(process.execPath,[
        resolve(dir,'dev/experiments/physics/002-physics-api-harness.mjs'),'--only=api','--backend='+id,'--json'
      ],{cwd:dir,encoding:'utf8'}));
      assert(report.apiCoverage.complete && report.api.every(row=>row.status==='ok'));
      const ms = report.api.find(row=>row.tool==='workbench.step')?.elapsedMs;
      assert(Number.isFinite(ms) && ms>0);
      samples[n].push(ms);
    }
    const [base,head] = samples.map(median);
    const [a,b] = versions.map(v=>v['node_modules/'+pkg]?.version);
    const result = `${id} ${a} → ${b}: median managed workbench.step ${base} → ${head} ms over 5 fresh processes per side (two fixed steps; not FPS).`;
    console.log(result,JSON.stringify(samples));
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,result+'\n\n');
    if (head>1.5*base && head-base>0.25)
      console.warn('::warning::Measured step slowdown; repeat on target hardware before merging. '+result);
  }
}
