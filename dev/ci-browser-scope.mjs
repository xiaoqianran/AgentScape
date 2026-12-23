// Default to full browser coverage. Only regular non-executable report/document
// additions or edits in these non-shipping locations may take the light PR path.
import {execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const report=/^(?:docs\/archive\/(?:history|research)\/[a-z0-9][a-z0-9._-]*\.md|docs\/evidence\/[a-z0-9][a-z0-9._-]*\.(?:md|json)|dev\/benchmarks\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\.md|[a-z0-9][a-z0-9._-]*-samples\.csv))$/;
export function reportOnly(raw){
  const fields=raw.split('\0');
  if(fields.pop()!==''||!fields.length||fields.length%2)return false;
  for(let i=0;i<fields.length;i+=2){
    const entry=fields[i].match(/^:(000000|100644) 100644 [0-9a-f]{40} [0-9a-f]{40} ([AM])$/);
    if(!entry||((entry[1]==='000000')!==(entry[2]==='A'))||!report.test(fields[i+1]))return false;
  }
  return true;
}

export function browserScope({event,base,head,git}){
  if(event!=='pull_request'||![base,head].every(s=>/^[0-9a-f]{40}$/.test(s||'')))return 'full';
  try{
    // Compare the exact tested merge to its first parent. No GitHub changed-file
    // API truncation; deletes (including the old half of a rename) fail closed.
    if(git(['show','-s','--format=%P','HEAD']).trim()!==base+' '+head)return 'full';
    return reportOnly(git(['diff-tree','--no-commit-id','--no-renames','--no-abbrev','--raw','-r','-z',base,'HEAD']))?'reports':'full';
  }catch{return 'full';}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const mode=browserScope({event:process.env.GITHUB_EVENT_NAME,base:process.env.BASE_SHA,head:process.env.HEAD_SHA,
    git:args=>execFileSync('git',args,{encoding:'utf8',maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']})});
  console.log(mode==='reports'?'Report-only PR: browser execution skipped; all non-browser checks remain active.':'Full browser acceptance required.');
  appendFileSync(process.env.GITHUB_OUTPUT,'mode='+mode+'\n');
}
