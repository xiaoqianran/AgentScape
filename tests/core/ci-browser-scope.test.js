import {describe,it,expect} from 'vitest';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {verifyMain,sendCheck} from '../../dev/request-reconciled-ci.mjs';
import {affectedCI,browserScope,classifyChanges,reportOnly} from '../../dev/ci-browser-scope.mjs';

const sha='a'.repeat(40),head='b'.repeat(40);
const entry=(path,status='M',from='100644',to='100644')=>':'+from+' '+to+' '+sha+' '+head+' '+status+'\0'+path+'\0';
const doc='docs/evidence/observatory.json';
describe('CI browser reporting-only allowlist',()=>{
  it('accepts only regular report additions and edits, and rejects deletes, renames and executable mode changes',()=>{
    expect(reportOnly(entry(doc,'A','000000')+entry('dev/benchmarks/maze-samples.csv')+entry('docs/archive/history/roadmap.md'))).toBe(true);
    for(const raw of ['',entry('src/model.js'),entry(doc,'D','100644','000000'),entry(doc,'R100'),entry(doc,'T','120000'),
      entry(doc,'M','100644','100755'),entry('.github/workflows/agentscape-check.yml'),entry('sdk/python/README.md'),
      entry('dev/benchmarks/world-partition.mjs'),entry('docs/architecture/target-architecture.md'),entry('examples/world/README.md'),
      entry('tests/browser/demo.spec.js'),entry('package-lock.json'),entry('public/assets/model.bin'),entry(doc+'\n'),
      entry('docs/evidence/other/../script.md'),entry(doc)+'garbage',entry(doc)+entry('vite.config.js')])expect(reportOnly(raw),raw).toBe(false);
  });
  it('never lightens non-PR refs, incomplete git data, wrong parents or an empty merge',()=>{
    const git=()=>{throw Error('unavailable')};
    for(const event of ['push','repository_dispatch','workflow_dispatch','pull_request'])expect(browserScope({event,base:sha,head,git})).toBe('full');
    for(const parents of ['','bad',head+' '+sha,sha+' '+head]){
      expect(browserScope({event:'pull_request',base:sha,head,git:args=>args[0]==='show'?parents:''})).toBe('full');
    }
  });
  it('classifies the real merge tree relative to the verified first parent without dropping previous rename paths',()=>{
    const dir=mkdtempSync(join(tmpdir(),'agentscape-ci-'));
    const git=args=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe']});
    const commit=()=>{git(['add','.']);git(['-c','user.name=test','-c','user.email=test@example.invalid','commit','-m','test']);};
    try{
      git(['init','-b','main']);writeFileSync(join(dir,'runtime.js'),'module.exports=1;');commit();
      for(const [branch,rename,want] of [['doc',false,'reports'],['move',true,'full']]){
        git(['checkout','-b',branch]);mkdirSync(join(dir,'docs/evidence'),{recursive:true});
        if(rename)git(['mv','runtime.js',doc]);else writeFileSync(join(dir,doc),'{}');
        commit();const h=git(['rev-parse','HEAD']).trim();git(['checkout','main']);const b=git(['rev-parse','HEAD']).trim();
        git(['-c','user.name=test','-c','user.email=test@example.invalid','merge','--no-ff',branch,'-m','test merge']);
        expect(browserScope({event:'pull_request',base:b,head:h,git})).toBe(want);
        const script=fileURLToPath(new URL('../../dev/ci-browser-scope.mjs',import.meta.url));
        const env={...process.env,GITHUB_EVENT_NAME:'pull_request',BASE_SHA:b,HEAD_SHA:h,GITHUB_OUTPUT:join(dir,'.out')};
        delete env.GITHUB_STEP_SUMMARY;
        writeFileSync(env.GITHUB_OUTPUT,'');
        const cli=(...args)=>execFileSync(process.execPath,[script,...args],{cwd:dir,env,encoding:'utf8'});
        const replay=JSON.parse(cli('--replay',git(['rev-parse','HEAD']).trim()));
        expect(replay.scope).toBe(want);expect(cli('--shadow')).toContain(JSON.stringify(replay));
        expect(readFileSync(env.GITHUB_OUTPUT,'utf8')).toBe('');
        cli();expect(readFileSync(env.GITHUB_OUTPUT,'utf8')).toBe('mode='+want+'\n');
        rmSync(env.GITHUB_OUTPUT);
        git(['checkout','-B','main',b]);
      }
    }finally{rmSync(dir,{force:true,recursive:true});}
  });
});

describe('affected CI advisory plan',()=>{
  const py='sdk/python/agentscape/world.py',fixture='tests/fixtures/life-resident-shift-host.mjs';
  const gitFor=raw=>args=>args[0]==='show'?sha+' '+head:raw;
  it('unions known downstream workers deterministically without granting a production skip',()=>{
    expect(classifyChanges(entry(py)).workers).toEqual(['runtime','python-sdk']); // runtime owns the live MCP contract
    const a=entry(py)+entry('apps/studio/ui/Toolbar.js'),b=entry('apps/studio/ui/Toolbar.js')+entry(py);
    expect(classifyChanges(a)).toEqual(classifyChanges(b));
    expect(classifyChanges(a).workers).toContain('browser/6');
    expect(classifyChanges(a).workers).not.toContain('asset-compiler');
    expect(browserScope({event:'pull_request',base:sha,head,git:gitFor(a)})).toBe('full');
    expect(classifyChanges(entry('apps/agent-host/backends/pi/sdk.mjs')).workers).toContain('tests/core');
    expect(classifyChanges(entry('services/asset-compiler/part_geometry.py')).workers).toContain('extensions');
    expect(classifyChanges(entry(fixture)).workers).toHaveLength(11);
    expect(classifyChanges(entry('tests/browser/new.spec.js')).workers).toHaveLength(7);
    expect(classifyChanges(entry('tests/world/repro.test.js')).workers).toEqual(['runtime','tests/core','tests/ui','tests/world']);
    expect(classifyChanges(entry(doc)).workers).toEqual(['runtime']);
    expect(reportOnly(entry('dev/benchmarks/ci-config.md'))).toBe(true);
  });
  it('keeps unknown, ambiguous, shared, release, workflow and dependency changes full',()=>{
    const cases=['modules/physics/world.js','sdk/typescript/index.ts','apps/studio/vite.config.js',
      'apps/agent-host/backends/pi/package-lock.json','sdk/python/uv.lock','tests/fixtures/world.json',
      'apps/studio/../python/foo.py','.github/workflows/agentscape-check.yml','apps/life/foo.js\n'];
    for(const file of cases){
      const p=classifyChanges(entry(py)+entry(file));expect(p.scope,file).toBe('full');expect(p.workers).toHaveLength(13);
    }
    for(const event of ['push','schedule','workflow_dispatch','repository_dispatch'])
      expect(affectedCI({event,base:sha,head,git:gitFor(entry(py))}).scope).toBe('full');
    expect(affectedCI({event:'pull_request',base:sha,head,git:()=>{throw Error('missing')}}).scope).toBe('full');
  });
  it('does not connect the candidate preview to any selection or release gate',()=>{
    const workflow=readFileSync(new URL('../../.github/workflows/agentscape-check.yml',import.meta.url),'utf8');
    expect(workflow.match(/run: node dev\/ci-browser-scope\.mjs --shadow/g)).toHaveLength(1);
    expect(workflow).not.toMatch(/if:.*(?:shadow|affected)|needs:.*(?:shadow|affected)/);
    expect(workflow).toContain('git show "$BASE_SHA:dev/ci-browser-scope.mjs"');
  });
});

describe('changed CNB main CI delivery',()=>{
  it('sends one checks-only event for the exact observed tip; mismatch, malformed input and failed delivery stay visible',()=>{
    let calls=[];
    const dispatch=(expected,tip=sha,delivered=true)=>sendCheck({expected,repo:'test/repo',run:(program,args,options)=>{
      if(program==='git'){
        expect(args).toEqual(['ls-remote','--exit-code','origin','refs/heads/main']);return tip+'\trefs/heads/main\n';
      }
      expect(program).toBe('gh');expect(args).toEqual(['api','--method','POST','repos/test/repo/dispatches','--input','-']);
      calls.push(JSON.parse(options.input));if(!delivered)throw Error('delivery failed');
    }});
    expect(()=>dispatch(sha,head)).toThrow('GitHub main moved');expect(()=>dispatch('not a sha')).toThrow('Invalid reconciled commit');
    expect(calls).toHaveLength(0);dispatch(sha);expect(calls).toEqual([{event_type:'cnb-main-ci',client_payload:{expected_sha:sha}}]);
    expect(()=>dispatch(sha,sha,false)).toThrow('CI was not confirmed');
  });
});

it('wires distinct reconcile and check events, a push-only release gate, and fails an incorrect dispatched SHA',()=>{
  const read=file=>readFileSync(new URL('../../.github/workflows/'+file,import.meta.url),'utf8');
  const check=read('agentscape-check.yml'),sync=read('cnb-to-github.yml');
  expect(check).toMatch(/push:\n    branches: \[main\]\n    tags: \['\*\*'\]/);
  expect(check).toContain("types: [cnb-main-ci]");expect(sync).not.toContain('types: [cnb-main-ci]');
  expect(sync).toContain('types: [cnb-main-updated]');expect(check).not.toContain('types: [cnb-main-updated]');
  expect(sync).toContain("!cancelled() && steps.sync.outputs.advanced_sha != ''");
  expect(sync).not.toContain('actions: write');expect(check).toContain("github.event_name == 'repository_dispatch' && '-cnb-ci' || github.event_name == 'workflow_dispatch' && '-manual' || ''");
  expect(check).toContain('cancel-in-progress: true');
  expect(check.match(/release-gate:[\s\S]*?needs:/)[0]).toContain("github.event_name == 'push'");
  expect(check).toContain('node dev/request-reconciled-ci.mjs verify');expect(sync).toContain('node dev/request-reconciled-ci.mjs send');
  expect(check).toContain('git show "$BASE_SHA:dev/ci-browser-scope.mjs"');expect(check).not.toMatch(/run: node dev\/ci-browser-scope\.mjs\s*$/m);
  verifyMain(sha,sha,'refs/heads/main');
  for(const [ref,expected] of [['refs/heads/main',head],['refs/heads/other',sha],['refs/heads/main','invalid']])
    expect(()=>verifyMain(expected,sha,ref)).toThrow('Reconciled SHA mismatch');
});
