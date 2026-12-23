import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { cpus, release, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';

const root=fileURLToPath(new URL('../..',import.meta.url));
const {values}=parseArgs({options:{
  out:{type:'string'}, backend:{type:'string'}, 'depot-only':{type:'boolean'}
}});
if(values.backend&&!['webgl2','webgpu'].includes(values.backend))throw Error('INVALID_BACKEND');
const shell=(file,args,options={})=>execFileSync(file,args,{cwd:root,encoding:'utf8',maxBuffer:8*1024*1024,...options}).trim();
const git=(...args)=>shell('git',args);
const phase=(name,env={},timeout=90000)=>JSON.parse(shell(process.execPath,['dev/benchmarks/'+name+'.mjs'],
  {timeout,env:{...process.env,...env},stdio:['ignore','pipe','inherit']}));
async function digest(path){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(join(root,path)))hash.update(chunk);
  return hash.digest('hex');
}
function driver(){
  try{return {value:shell('nvidia-smi',['--query-gpu=name,driver_version','--format=csv,noheader'],
    {timeout:5000,stdio:['ignore','pipe','ignore']}),scope:'OS NVIDIA inventory, not renderer selection'};}
  catch{return {unavailable:'nvidia-smi unavailable'};}
}
const inputFiles=['examples/music-estate/world.js','examples/music-estate/main.js','examples/music-estate/far-forest.js',
  'examples/rehearsal-loft/loft.js','examples/rehearsal-loft/piano.js','examples/parallel-depot/world.js',
  'public/assets/agent-robot.glb','public/assets/cabinet.glb','public/assets/freight/cheesebox-01-1k.glb'];
const fingerprints=Object.fromEntries(await Promise.all(inputFiles.map(async path=>[path,await digest(path)])));
const depot=Array.from({length:2},()=>phase('engine-scoreboard-depot'));
assert.deepEqual(depot[0].proof.checks,depot[1].proof.checks);
assert.deepEqual(depot[0].persistence.restoredChecks,depot[1].persistence.restoredChecks);
assert.deepEqual(depot[0].resources,depot[1].resources);
for(const [id,p] of Object.entries(depot[0].proof.finalPose))
  assert.ok(Math.hypot(...p.map((n,i)=>n-depot[1].proof.finalPose[id][i]))<.005,id);
const depotGate={checksMatch:true,poseToleranceM:.005,
  tickCountsMatch:['navigation','pickup','placement'].every(name=>depot[0][name].ticks===depot[1][name].ticks)};

let visual={unavailable:'Explicit --depot-only; no hardware renderer measured'};
if(!values['depot-only']){
  const output=await mkdtemp(join(tmpdir(),'agentscape-engine-dist-'));
  try{
    await build({root,logLevel:'error',build:{outDir:output,emptyOutDir:false}});
    visual=phase('music-estate',{ESTATE_DIST:output,ESTATE_BACKEND:values.backend||'',ESTATE_RESIDENCY:'stream',ESTATE_QUALITY:'0'},270000);
    assert.equal(visual.served,'production');
    assert.ok(visual.cases.some(item=>item.runs?.length===2));
    // Positive all-resident control on the same route, one hardware backend.
    const controlBackend=visual.cases.find(item=>item.runs)?.backend;
    const control=phase('music-estate',{ESTATE_DIST:output,ESTATE_BACKEND:controlBackend,ESTATE_RESIDENCY:'all',ESTATE_QUALITY:'0'},140000);
    assert.equal(control.served,'production');
    const stream=visual.cases.find(item=>item.backend===controlBackend).runs[0];
    const resident=control.cases[0].runs[0];
    assert.deepEqual(resident.assets,stream.assets);
    assert.deepEqual(resident.authored,stream.authored);
    assert.deepEqual(resident.closestCellCoverage,stream.closestCellCoverage);
    assert.ok(stream.residentChunks[1]<resident.residentChunks[1]);
    visual.cases.push(...control.cases);
    for(const item of visual.cases){
      if(item.unavailable)continue;
      const [a,b]=item.runs;
      assert.deepEqual(a.authored,b.authored);
      assert.deepEqual(a.closestCellCoverage,b.closestCellCoverage);
      assert.deepEqual(a.assets,b.assets);
    }
  }finally{await rm(output,{recursive:true,force:true});}
}
const report={schema:'agentscape.engine-scoreboard.v1',recordedAt:new Date().toISOString(),
  revision:git('rev-parse','HEAD'),dirty:Boolean(git('status','--porcelain')),host:{
    cpu:cpus()[0]?.model,node:process.version,platform:process.platform,arch:process.arch,os:release(),gpu:driver()
  },workloads:{
    depot:'Two fresh Node processes; native-scene persistence identity, scripted fixed-step physical acceptance; no renderer, network or model',
    estate:'Production Chromium, fixed authored route/forest seeds, stream policy; separate from physics and no cross-workload score'
  },fingerprints,depotGate,depot,visual};
const json=JSON.stringify(report,null,2)+'\n';
if(values.out){
  const path=resolve(values.out);
  await mkdir(dirname(path),{recursive:true});
  await writeFile(path,json,{flag:'wx'});
}
process.stdout.write(json);
