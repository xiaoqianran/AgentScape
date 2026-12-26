import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

export function summarize(rows){
  const of=type=>rows.filter(r=>r.type===type);
  const calls=of('call'),steps=of('step'),ends=of('end'),opens=of('open');
  const sum=(rs,key)=>rs.reduce((s,r)=>s+(r[key]??0),0);
  const count=(rs,key)=>Object.fromEntries([...new Set(rs.map(r=>r[key]))].map(k=>[k,rs.filter(r=>r[key]===k).length]));
  function usage(list){
    const sent=list.filter(r=>r.sent);
    return {attempts:list.length,sent:sent.length,metered:sent.filter(r=>r.total!=null).length,
      input:sum(sent,'input'),output:sum(sent,'output'),total:sum(sent,'total')};
  }
  const daily=ends.map(({day,snapshot:s})=>{
    const inDay=r=>Math.floor(r.minute/1440)===day;
    const actions=steps.filter(inDay),notes=s.piano?.history.find(r=>r.day===day);
    return {day:day+1,...usage(calls.filter(inDay)),sources:count(actions,'source'),blocked:actions.filter(a=>a.status!=='verified').length,
      stock:s.player.stock,player:s.player.balance,balance:s.balance,piano:notes??null,days:s.memory.days.length};
  });
  const final=ends.at(-1)?.snapshot;
  const checks={
    verified:steps.length>0&&steps.every(r=>r.status==='verified'),
    budget:daily.every(d=>d.attempts<=24),
    noDuplicateWages:final?.ledger.filter(r=>r.kind==='wage').length===2&&new Set(final.ledger.map(r=>r.id)).size===final.ledger.length,
    sevenDays:ends.length===7&&daily.every((d,i)=>d.day===i+1&&d.days===d.day),
    continuity:steps[0]?.minute===0&&steps.every((s,i)=>!i||s.minute===steps[i-1].minute+(steps[i-1].status==='blocked'?10:60))&&steps.at(-1)?.minute>=10020,
    restart:[0,1,2,3,4,5,6].every(day=>opens.some(o=>o.day===day&&o.epoch))&&
      new Set(opens.map(o=>o.epoch)).size===opens.length,
    modelDaily:daily.length===7&&daily.every(d=>d.sources.model>0),
    memory:[1,2,3,4,5,6].every(d=>calls.some(c=>Math.floor(c.minute/1440)===d&&c.yesterday===d-1&&c.http===200)),
    trade:final?.balance===16&&final.player.balance===12&&final.player.lamp.ownerId==='life_resident_a'&&final.player.lamp.installed&&final.ledger.length===3,
    empty:final?.player.stock===0&&calls.some(c=>c.minute>steps.find(s=>s.stock===0)?.minute&&!c.actions.includes('work_cafe'))&&!calls.some(c=>c.minute>steps.find(s=>s.stock===0)?.minute&&c.actions.includes('work_cafe')),
    practice:daily.length===7&&daily.every(d=>d.piano?.count>0),
    intervention:of('player-coffee').length===1&&of('intervention').length===1,
    recovery:calls.some(c=>c.offline&&steps.some(s=>s.minute===c.minute&&s.source==='fallback')&&steps.some(s=>s.minute>c.minute&&s.source==='model'))
  };
  return {model:of('start')[0].model,checks,servedModels:count(calls.filter(r=>r.model),'model'),usage:usage(calls),errors:count(calls.filter(r=>r.error),'error'),
    sources:count(steps,'source'),results:count(steps,'status'),actions:count(steps,'action'),daily};
}
import {pathToFileURL} from 'node:url';

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  run(process.argv[2]);
}

function run(directory){
const rows=readFileSync(join(directory,'events.jsonl'),'utf8').trim().split('\n').map(s=>JSON.parse(s));
const report=summarize(rows);
const calls=rows.filter(r=>r.type==='call'),steps=rows.filter(r=>r.type==='step');
report.fallbacks=steps.filter(s=>s.source==='fallback').map(s=>{
  const call=calls.find(c=>c.minute===s.minute);
  return {minute:s.minute,action:s.action,reason:call?.offline?'injected-disconnect':call?.error??'invalid-response',
    recoveredAt:steps.find(r=>r.minute>s.minute&&r.source==='model')?.minute??null};
});
const times=calls.filter(c=>c.http===200).map(r=>r.ms).sort((a,b)=>a-b);
report.latencyMs={median:times[Math.floor(times.length/2)],p95:times[Math.ceil(.95*times.length)-1]};
report.processStarts=rows.filter(r=>r.type==='open').length;
report.pianoKeys=rows.findLast(r=>r.type==='end')?.snapshot.piano?.totalKeys;
// Explicit display rates only. Missing supplier usage is never billed as zero.
const inputRate=Number(process.env.R6_INPUT_PER_MILLION),outputRate=Number(process.env.R6_OUTPUT_PER_MILLION);
if([inputRate,outputRate].every(n=>Number.isFinite(n)&&n>=0)){
  report.ratesUSDPerMillion={input:inputRate,output:outputRate};
  for(const stats of [report.usage,...report.daily]){
    stats.estimatedUSD=(stats.input*inputRate+stats.output*outputRate)/1e6;
    stats.unmetered=stats.sent-stats.metered;
  }
}
const start=rows.find(r=>r.type==='start')?.quota,end=rows.findLast(r=>r.type==='finish')?.quota;
report.keyQuotaDelta=Number.isSafeInteger(start)&&Number.isSafeInteger(end)?end-start:null;
writeFileSync(join(directory,'summary.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
if(!Object.values(report.checks).every(Boolean))process.exitCode=1;
}
