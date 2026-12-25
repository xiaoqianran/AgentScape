import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe,expect,it} from 'vitest';
import {judgeHomeWorkspace} from '../../dev/benchmarks/home-workspace-judge.mjs';

const sample = powered => ({
  world:{revision: powered ? 3 : 1, tick: powered ? 180 : 30, cupId:'blue-cup',
    support:{subject:'blue-cup',predicate:'ON',object:'study-desk',surfaceId:'top',verified:powered,truth:powered?'true':'false',
      evidenceKind:powered?'solver-contact+spatial-geometry':null,contactCount:powered?1:0,geometrySupported:powered},
    display:{source:'remote',reason:'connected'}},
  ownerLamp:powered, guestLamp:false,
});

describe('offline Home desk judge',()=>{
  it('accepts independently observed semantic change + contact; repeated grading cannot mutate evidence',()=>{
    const episode={before:sample(false),after:sample(true)};
    const copy=structuredClone(episode);
    const grade=judgeHomeWorkspace(episode.before,episode.after);
    expect(grade.status).toBe('verified');
    expect(judgeHomeWorkspace(episode.before,episode.after)).toEqual(grade);
    expect(episode).toEqual(copy); // includes world revision/tick and both actual app values
  });
  it.each([
    ['no cup',s=>{s.world.cupId=null;}],
    ['wrong contact target',s=>{s.world.support.object='floor';}],
    ['wrong surface',s=>{s.world.support.surfaceId='bottom';}],
    ['wrong subject',s=>{s.world.support.subject='other-cup';}],
    ['wrong relation',s=>{s.world.support.predicate='NEAR';}],
    ['receipt only',s=>{s.world.support={verified:true,result:'succeeded'};}],
    ['contact missing',s=>{s.world.support.contactCount=0;}],
    ['unsupported geometry',s=>{s.world.support.geometrySupported=false;}],
    ['lamp unchanged',s=>{s.ownerLamp=false;}],
    ['guest changed',s=>{s.guestLamp=true;}],
    ['closed',s=>{s.ownerLamp=null;}],
    ['expired fallback with stale lamp',s=>{s.world.display={source:'local',reason:'unavailable'};}],
    ['guest unavailable',s=>{s.guestLamp=null;}],
    ['missing tick',s=>{delete s.world.tick;}],
  ])('rejects %s even if command reports success or frame changes',(_label,change)=>{
    const after=sample(true);change(after);
    Object.assign(after,{command:{status:'succeeded'},frameChanged:true});
    expect(judgeHomeWorkspace(sample(false),after).status).not.toBe('verified');
  });
  it('rejects an owner lamp already on, a previously solved cup, or unknown baseline',()=>{
    const placed=sample(false);Object.assign(placed.world.support,{verified:true,truth:'true'});
    const unknown=sample(false);unknown.world.support.truth='unknown';
    expect(judgeHomeWorkspace(placed,sample(true)).status).toBe('incomplete');
    expect(judgeHomeWorkspace(unknown,sample(true)).status).toBe('incomplete');
    expect(judgeHomeWorkspace(sample(true),sample(true)).status).not.toBe('verified');
    expect(judgeHomeWorkspace(null,sample(true)).status).not.toBe('verified');
  });
});
it('grades an evidence file without modifying it; nonzero exits distinguish incomplete and invalid input',async()=>{
  const root=await mkdtemp(join(tmpdir(),'home-desk-bench-'));
  const script=fileURLToPath(new URL('../../dev/acceptance/score-home-workspace.mjs',import.meta.url));
  const path=join(root,'episode.json'), expired=sample(true);expired.ownerLamp=null;
  const evidence=JSON.stringify({before:sample(false),after:sample(true),expired});
  try {
    await writeFile(path,evidence);
    const grade=(...args)=>spawnSync(process.execPath,[script,path,...args],{encoding:'utf8'});
    const ok=grade(),negative=grade('expired');
    expect(ok.status).toBe(0);expect(JSON.parse(ok.stdout).status).toBe('verified');
    expect(negative.status).toBe(1);expect(JSON.parse(negative.stdout).checks.ownerLampChanged).toBe(false);
    expect(grade('absent-stage').status).toBe(2);
    expect(await readFile(path,'utf8')).toBe(evidence);
  } finally {await rm(root,{recursive:true,force:true});}
});
