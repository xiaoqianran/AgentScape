// Actual Life industry ledger, not Rapier production or external commerce.
// Offline policies are acceptance fixtures; --live submits real model choices.
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {industryResearchPolicy} from '../../apps/agent-host/LifeModelPolicy.js';

export const workshopBook={
  bracket:{inputs:{blank:1},price:10,demand:4,ticks:6,
    tool:{material:'parts',build:2,life:3,repairs:1,buildTicks:6,repairTicks:3,recycleTicks:1}},
  blank:{inputs:{stock:1},ticks:4}
};
export const workshopRaw=()=>({stock:40,parts:16});
const a='life_resident_a',b='life_resident_b';

export function workshopTotals(state){
  const sale=state.history.filter(j=>j.kind==='sale'),samples=state.history.filter(j=>j.kind==='sample');
  return {sold:Object.values(state.sold).reduce((n,v)=>n+v,0),
    sales:sale.length,sampleUnits:samples.reduce((n,j)=>n+j.quantity,0),sampleBatches:samples.length,
    gameMinutes:state.workshop.elapsed,scheduledEnd:state.next,
    productionWorkMinutes:state.history.reduce((n,j)=>n+j.workTicks,0),
    toolingMinutes:state.history.reduce((n,j)=>n+j.maintenanceTicks,0),
    cash:Object.values(state.cash).reduce((n,v)=>n+v,0),market:state.market,stock:state.raw,
    toolingSpent:state.history.reduce((n,j)=>n+(j.tooling?.delta??0),0),
    reproduced:state.workshop.findings.filter(f=>f.replication&&!f.counterexample).length,
    disputed:state.workshop.findings.filter(f=>f.counterexample).length,
    reused:state.history.filter(j=>j.kind==='sale'&&j.finding&&state.workshop.findings.some(f=>f.id===j.finding&&
      f.replication&&j.minute>state.history.find(r=>r.job===f.replication).minute)).length};
}

export async function factoryEpisode({live=false,policyA,policyB,limit=16,turnLimit=20,target=32,request}={}){
  if(!Number.isSafeInteger(limit)||limit<1||limit>32||!Number.isSafeInteger(turnLimit)||turnLimit<1||turnLimit>64||
      !Number.isSafeInteger(target)||target<1||target>40||live&&(policyA||policyB)||!live&&(typeof policyA!=='function'||typeof policyB!=='function'))
    throw Error('LIFE_FACTORY_EPISODE_CONFIG');
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'resident-factory-')),principal={},player={},readerA={},readerB={};
  let minute=0,requests=0,state;
  const views=[],turns=[];
  const bounded=(url,opts)=>{if(requests>=limit)throw Error('LIFE_LIVE_REQUEST_LIMIT');requests++;return (request??fetch)(url,opts);};
  const wrap=(policy)=>async view=>{
    const row={view:structuredClone(view)};views.push(row);
    try{return row.proposal=await policy(view);}catch(error){row.error=/^[A-Z0-9_]+$/.test(error?.message??'')?error.message:'MODEL_UNAVAILABLE';throw error;}
  };
  const policies=[policyA,policyB].map(p=>wrap(live?industryResearchPolicy(process.env,undefined,bounded):p));
  const open=serve=>withResidentShiftHost({directory,worldId:'factory',ownerId:'owner',principal,
    playerPrincipal:player,grants:new Map([[readerA,a],[readerB,b]]),now:()=>1700000000000+minute*60000,pollMs:999999,
    autonomy:{policy:'duo',industry:{book:workshopBook,raw:workshopRaw(),policy:policies[0],research:{peerPolicy:policies[1]}}}},serve);
  const run=async(host,count)=>{
    for(let i=0;i<count&&turns.length<turnLimit&&requests<limit;i++){
      if(state&&workshopTotals(state).sold>=target)break;
      minute=state?.next??0;
      await host.wake(principal);
      const full=host.observe(principal).industry;
      if(full.version!==(state?.version??0)+1)throw Error('LIFE_FACTORY_JOB_NOT_COMMITTED');
      const newJob=full.history.at(-1);
      turns.push({minute,version:full.version,job:newJob?.minute===minute?newJob:null,status:full.status,
        rejection:full.workshop.rejections?.find(r=>r.minute===minute)??null,public:host.observe(player).industry.workshop,
        readerA:host.observe(readerA).industry.workshop,readerB:host.observe(readerB).industry.workshop});
      state=full;
    }
  };
  try{
    // Freeze actual state after the first decision and several later decisions;
    // all subsequent orders are admitted from the restored host checkpoint.
    for(const count of [1,3,turnLimit])await open(host=>run(host,count));
    const restored=await open(host=>host.observe(principal).industry);
    if(JSON.stringify(restored)!==JSON.stringify(state))throw Error('LIFE_FACTORY_REOPEN_CHANGED');
    return {policy:live?'configured language models':'offline fixtures',target,requests,views,turns,
      state:restored,totals:workshopTotals(restored)};
  }finally{await rm(directory,{recursive:true,force:true});}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(!process.argv.includes('--live'))throw Error('Use the offline factory tests, or explicitly opt in with --live.');
  console.log(JSON.stringify(await factoryEpisode({live:true,limit:Number(process.env.LIFE_LIVE_MAX_REQUESTS??16)}),null,2));
}
