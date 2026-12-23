// Only a changed GitHub main needs this separate checks-only event.
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const validSha=sha=>typeof sha==='string'&&/^[0-9a-f]{40}$/.test(sha);

export function verifyMain(expected,actual,ref){
  if(!validSha(expected)||actual!==expected||ref!=='refs/heads/main')
    throw Error('Reconciled SHA mismatch. CI did not verify the requested commit; inspect current main.');
}
export function sendCheck({expected,repo,run=execFileSync}){
  if(!validSha(expected))throw Error('Invalid reconciled commit');
  const tip=run('git',['ls-remote','--exit-code','origin','refs/heads/main'],{encoding:'utf8'}).trim();
  if(tip!==expected+'\trefs/heads/main')throw Error('GitHub main moved before CI dispatch. Verify the latest tip’s check.');
  try{
    run('gh',['api','--method','POST','repos/'+repo+'/dispatches','--input','-'],{
      input:JSON.stringify({event_type:'cnb-main-ci',client_payload:{expected_sha:expected}}),stdio:['pipe','inherit','inherit']
    });
  }catch{
    throw Error('CI was not confirmed; inspect Actions, then manually run AgentScape Check on main and confirm its SHA.');
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const env=process.env;
  if(process.argv[2]==='verify')verifyMain(env.EXPECTED_SHA,env.GITHUB_SHA,env.GITHUB_REF);
  else if(process.argv[2]==='send'){
    sendCheck({expected:env.RECONCILED_SHA,repo:env.GITHUB_REPOSITORY});
    console.log('Requested AgentScape Check for '+env.RECONCILED_SHA+'; verify the run, not just this receipt.');
  }else throw Error('Expected send or verify');
}
