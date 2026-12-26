import {appendFileSync,readFileSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {lifeModelPolicy} from '../../apps/agent-host/LifeModelPolicy.js';

const env=process.env;
if(env.R6_LIVE!=='1')throw Error('Set R6_LIVE=1 for seven simulated days of billable inference');
const directory=process.argv[2]||mkdtempSync(join(tmpdir(),'life-r6-'));
const log=join(directory,'events.jsonl');
const record=row=>appendFileSync(log,JSON.stringify(row)+'\n');
const read=()=>readFileSync(log,'utf8').trim().split('\n').map(s=>JSON.parse(s));
const binding=env.AGENTSCAPE_TEST_LLM_BASE_URL;
async function quota(){
  if(env.R6_NEWAPI!=='1')return null;
  try{
    const r=await fetch(new URL('/api/usage/token/',binding),{redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+env.AGENTSCAPE_TEST_LLM_API_KEY}});
    const value=(await r.json()).data.total_used;
    return Number.isSafeInteger(value)?value:null;
  }catch{return null;}
}
if(!process.argv[3]){
  console.log(directory);
  if(!process.argv[2])record({type:'start',model:env.AGENTSCAPE_TEST_LLM_MODEL,quota:await quota()});
  const rows=read();
  for(let day=rows.filter(r=>r.type==='end').length;day<7;day++){
    const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url),directory,String(day)],{stdio:'inherit'});
    assert.equal(result.status,0);
  }
  record({type:'finish',quota:await quota()});
  const summary=spawnSync(process.execPath,[fileURLToPath(new URL('./life-r6-summary.mjs',import.meta.url)),directory],{stdio:'inherit'});
  process.exitCode=summary.status??1;
}else{
  const day=Number(process.argv[3]),principal={},player={},rows=read();
  const previous=rows.filter(r=>r.type==='end').at(-1);
  let minute=day*1440,attempt,offline=day===3&&!rows.some(r=>r.offline);
  const policy=lifeModelPolicy(env,undefined,async(url,options)=>{
    attempt.sent=!offline;
    if(offline){
      offline=false;attempt.offline=true;
      throw new TypeError('injected disconnect');
    }
    const response=await fetch(url,{...options,redirect:'error'});
    attempt.http=response.status;
    if(response.ok){
      const {usage,model,id}=await response.clone().json();
      Object.assign(attempt,{model,id,input:usage?.prompt_tokens,output:usage?.completion_tokens,total:usage?.total_tokens,cost:usage?.cost});
    }
    return response;
  });
  const decide=async(view,signal)=>{
    const t=Date.now();
    attempt={minute,carried:view.carried,yesterday:view.memory.yesterday?.day,actions:view.actions};
    try{
      const choice=await policy(view,signal);
      if(!view.actions.includes(choice?.actionId))attempt.error='invalid-action';
      return choice;
    }catch(e){attempt.error=e instanceof SyntaxError?'invalid-json':e.cause?.code|| (e.name==='AbortError'?'timeout':/^TASK_COMPILER_[A-Z_]+$/.test(e.message)?e.message:'transport');throw e;}
    finally{attempt.ms=Date.now()-t;record({type:'call',...attempt});}
  };
  await withResidentShiftHost({directory,principal,playerPrincipal:player,worldId:'r6',ownerId:'owner',now:()=>1700000000000+minute*60000,pollMs:86400000,autonomy:{policy:decide}},async h=>{
    const state=()=>h.observe(principal).autonomy,ps=()=>h.observe(player);
    const request=()=>({epoch:ps().epoch,id:randomUUID(),expectedVersion:ps().playerVersion});
    const snap=()=>({balance:state().balance,ledger:state().ledger,history:state().history,memory:state().memory,piano:state().piano,player:ps().economy});
    if(previous&&!rows.some(r=>r.type==='step'&&r.minute>=minute))assert.deepEqual(JSON.parse(JSON.stringify(snap())),previous.snapshot);
    record({type:'open',day,pid:process.pid,epoch:ps().epoch});
    if(day===1&&!ps().playerRequests.length){
      const result=await h.coffee(player,request());
      assert.equal(result.status,'verified');
      record({type:'player-coffee',stock:ps().economy.stock,balance:ps().economy.balance});
    }
    if(day===2&&!rows.some(r=>r.type==='intervention')){
      const before=snap();
      await h.pause(principal,{paused:true,epoch:ps().epoch});await h.wake(principal);
      assert.deepEqual(snap(),before);
      await h.walk(player,{...request(),place:'creation_studio'});
      await h.pause(principal,{paused:false,epoch:ps().epoch});
      record({type:'intervention',day});
    }
    minute=Math.max(minute,state().next);
    while(minute<(day+1)*1440){
      await h.wake(principal);
      const a=state(),event=a.history.at(-1);
      assert.equal(event.minute,minute);assert(a.next>minute);
      record({type:'step',...event,balance:a.balance,stock:ps().economy.stock,energy:a.energy,sessions:a.piano?.sessions??0});
      minute=a.next;
    }
    const snapshot=snap();
    assert.equal(snapshot.memory.days.at(-1).day,day);
    record({type:'end',day,snapshot});console.log('Day',day+1,snapshot.balance,snapshot.player.stock,snapshot.piano?.sessions);
  });
}
