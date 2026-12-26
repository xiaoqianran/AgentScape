// This file is extracted by itself from the trusted PR base. No repository imports.
import {execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const sha=/^[0-9a-f]{40}$/;
const report=/^(?:docs\/archive\/(?:history|research)\/[a-z0-9][a-z0-9._-]*\.md|docs\/evidence\/[a-z0-9][a-z0-9._-]*\.(?:md|json)|dev\/benchmarks\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\.md|[a-z0-9][a-z0-9._-]*-samples\.csv))$/;
// These are existing PR workers, not a new set of dynamic check names.
// Start with coarse, reviewed consumer boundaries; a browser selection always means all six shards.
const browser=[1,2,3,4,5,6].map(n=>'browser/'+n);
const js=['runtime','tests/core','tests/ui','tests/world','extensions',...browser];
const all=[...js,'python-sdk','asset-compiler'];
const rules=[
  ['report',report,['runtime']],
  ['python-client-and-owner-mcp',/^sdk\/python\/(?:agentscape|tests)\/[\w/-]+\.py$/,['runtime','python-sdk']],
  ['python-asset-service-and-glb-consumers',/^services\/asset-compiler\/[\w-]+\.py$/,[...js,'asset-compiler']],
  ['optional-host-backend',/^apps\/agent-host\/(?:backends\/(?:(?:pi|dsh)\/sdk|installed)\.mjs|(?:Pi|Dsh)AgentBackend\.js)$/,js],
  ['host-studio-life-consumers',/^apps\/(?:agent-host|studio|life)\/[\w./-]+\.(?:js|jsx|mjs|ts|tsx|css|html|md)$/,js],
  ['node-test-fixture',/^tests\/(?:fixtures|agent-host\/fixtures)\/[\w/-]+\.mjs$/,js],
  ['unit-test-suites',/^tests\/(?:core|agent|agent-host|artifact|asset|contracts|generation|mcp|server|studio|observatory|rendering|world|integration|e2e)\/[\w/-]+\.test\.js$/,['runtime','tests/core','tests/ui','tests/world']],
  ['studio-browser-spec',/^tests\/browser\/[\w/-]+\.spec\.js$/,['runtime',...browser]],
];
// Config, metadata, shared fixtures, production engine and unknown paths are deliberately not guessed.
const configuration=/(?:^|\/)(?:[^/]*config\.[^/]+|package(?:-lock)?\.json|[^/]*\.lock)$/i;
const full=reason=>({scope:'full',reasons:[reason],workers:[...all]});

export function classifyChanges(raw){
  if(typeof raw!=='string')return full('missing-diff');
  const fields=raw.split('\0');
  if(fields.pop()!==''||!fields.length||fields.length%2)return full('invalid-or-empty-diff');
  const reasons=new Set(),workers=new Set();
  for(let i=0;i<fields.length;i+=2){
    const entry=fields[i].match(/^:(000000|100644) 100644 [0-9a-f]{40} [0-9a-f]{40} ([AM])$/);
    // --no-renames exposes moves as a deletion + addition: deletions and mode changes stay full.
    if(!entry||((entry[1]==='000000')!==(entry[2]==='A')))return full('non-regular-add-or-edit');
    const path=fields[i+1];
    if(!/^[\w./-]+$/.test(path)||path.split('/').some(s=>!s||s==='.'||s==='..')||(!report.test(path)&&configuration.test(path)))
      return full('configuration-or-ambiguous-path');
    const rule=rules.find(([,pattern])=>pattern.test(path));
    if(!rule)return full('unmapped-path:'+path);
    reasons.add(rule[0]);for(const worker of rule[2])workers.add(worker);
  }
  return {scope:reasons.size===1&&reasons.has('report')?'reports':'affected',
    reasons:[...reasons].sort(),workers:all.filter(worker=>workers.has(worker))};
}

export function affectedCI({event,base,head,git,revision='HEAD'}){
  if(event!=='pull_request')return full('not-a-pr');
  if(!sha.test(base??'')||!sha.test(head??'')||(revision!=='HEAD'&&!sha.test(revision)))return full('invalid-revision');
  try{
    if(git(['show','-s','--format=%P',revision]).trim()!==base+' '+head)return full('merge-parent-mismatch');
    return classifyChanges(git(['diff-tree','--no-commit-id','--no-renames','--no-abbrev','--raw','-r','-z',base,revision]));
  }catch{return full('git-unavailable');}
}

// Production shortcut is unchanged: only the original report allowlist can skip Chromium.
export function reportOnly(raw){return classifyChanges(raw).scope==='reports';}
const modeOf=plan=>plan.scope==='reports'?'reports':'full';
export function browserScope(options){return modeOf(affectedCI(options));}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const git=args=>execFileSync('git',args,{encoding:'utf8',maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']});
  if(process.argv[2]==='--replay'){
    const revision=process.argv[3];
    if(!sha.test(revision??''))throw Error('Usage: --replay <full historical merge commit SHA>');
    const [base,head]=git(['show','-s','--format=%P',revision]).trim().split(' ');
    console.log(JSON.stringify(affectedCI({event:'pull_request',base,head,revision,git})));
  }else{
    const plan=affectedCI({event:process.env.GITHUB_EVENT_NAME,base:process.env.BASE_SHA,head:process.env.HEAD_SHA,git});
    if(process.argv[2]==='--shadow'){
      const summary='CI scope (shadow only; no new checks skipped): '+JSON.stringify(plan);
      console.log(summary);
      if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
    }else{
      const mode=modeOf(plan);
      console.log(mode==='reports'?'Report-only PR: browser execution skipped; all non-browser checks remain active.':'Full browser acceptance required.');
      appendFileSync(process.env.GITHUB_OUTPUT,'mode='+mode+'\n');
    }
  }
}
