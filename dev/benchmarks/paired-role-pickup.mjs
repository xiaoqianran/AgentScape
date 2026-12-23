// Run with BENCH_BEFORE and BENCH_AFTER pointing to separate installed worktrees.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';

const before=process.env.BENCH_BEFORE,after=process.env.BENCH_AFTER;
assert.ok(before&&after,'set BENCH_BEFORE and BENCH_AFTER');
const paths=[before,after].map(root=>createRequire(resolve(root,'modules/physics/RapierPhysicsBackend.js')).resolve('@dimforge/rapier3d-compat'));
assert.notEqual(paths[0],paths[1],'install separate Rapier copies; sharing a Node module shares its WASM instance');
assert.ok(readFileSync(paths[0]).equals(readFileSync(paths[1])),'Rapier versions differ');
const order=process.argv.includes('--reverse')?'BAABABBA':'ABBABAAB';
const sizes=process.env.BENCH_COUNTS||'512,896,1024';
process.argv.push('--action-only');
let n=0;
for(const [stage,sequence] of [['warmup',order.slice(0,2)],['test',order]]){
  for(const label of sequence){
    process.env.BENCH_ROOT=label==='A'?before:after;
    process.env.BENCH_COUNTS=stage==='warmup'?'8,128':sizes;
    console.log('RUN',stage,label);
    // The harness creates and closes entirely new scenes. Runtime modules stay warm.
    await import('./actor-target-visibility.mjs?sample='+ ++n);
  }
}
