import {describe,it,expect} from 'vitest';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {browserScope,reportOnly} from '../../dev/ci-browser-scope.mjs';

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
        git(['checkout','-B','main',b]);
      }
    }finally{rmSync(dir,{force:true,recursive:true});}
  });
});

describe('changed CNB main CI delivery',()=>{
  it('sends one checks-only event for the exact observed tip; mismatch, malformed input and failed delivery stay visible',()=>{
    const dir=mkdtempSync(join(tmpdir(),'agentscape-dispatch-'));
    try{
      const file=join(dir,'request'),script=new URL('../../dev/request-reconciled-ci.sh',import.meta.url).pathname;
      writeFileSync(join(dir,'git'),'#!/bin/sh\n[ "$*" = "ls-remote --exit-code origin refs/heads/main" ] || exit 2\nprintf "%s\\trefs/heads/main\\n" "$TIP"\n',{mode:0o755});
      writeFileSync(join(dir,'gh'),'#!/bin/sh\n[ "$*" = "api --method POST repos/test/repo/dispatches --input -" ] || exit 2\ncat > "$CAPTURE"\nexit "$DELIVERY_STATUS"\n',{mode:0o755});
      const run=(expected,tip=sha,status=0)=>spawnSync('bash',[script],{env:{...process.env,PATH:dir+':'+process.env.PATH,
        RECONCILED_SHA:expected,TIP:tip,DELIVERY_STATUS:String(status),CAPTURE:file,GITHUB_REPOSITORY:'test/repo'}});
      expect(run(sha,head).status).not.toBe(0);expect(run('not a sha').status).not.toBe(0);expect(existsSync(file)).toBe(false);
      expect(run(sha).status).toBe(0);expect(JSON.parse(readFileSync(file,'utf8'))).toEqual({event_type:'cnb-main-ci',client_payload:{expected_sha:sha}});
      expect(run(sha,sha,1).status).not.toBe(0);
    }finally{rmSync(dir,{force:true,recursive:true});}
  });
});

it('wires distinct reconcile and check events, a push-only release gate, and fails an incorrect dispatched SHA',()=>{
  const read=file=>readFileSync(new URL('../../.github/workflows/'+file,import.meta.url),'utf8');
  const check=read('agentscape-check.yml'),sync=read('cnb-to-github.yml');
  expect(check).toMatch(/push:\n    branches: \[main\]\n    tags: \['\*\*'\]/);
  expect(check).toContain("types: [cnb-main-ci]");expect(sync).not.toContain('types: [cnb-main-ci]');
  expect(sync).toContain('types: [cnb-main-updated]');expect(check).not.toContain('types: [cnb-main-updated]');
  expect(sync).toContain("!cancelled() && steps.sync.outputs.advanced_sha != ''");
  expect(sync).not.toContain('actions: write');expect(check).toContain("&& '-cnb-ci' || ''");
  expect(check.match(/release-gate:[\s\S]*?needs:/)[0]).toContain("github.event_name == 'push'");
  const body=check.match(/name: Verify reconciled main identity[\s\S]*?run: \|\n([\s\S]*?)\n      - uses:/)[1];
  for(const [ref,expected,ok] of [['refs/heads/main',sha,true],['refs/heads/main',head,false],['refs/heads/other',sha,false]]){
    const r=spawnSync('bash',['-c',body],{env:{...process.env,GITHUB_REF:ref,GITHUB_SHA:sha,EXPECTED_SHA:expected}});
    expect(r.status===0).toBe(ok);
  }
});
