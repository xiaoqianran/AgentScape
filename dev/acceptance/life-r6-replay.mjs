import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const rows=fs.readFileSync(join(process.argv[2],'events.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
const directory=fs.mkdtempSync(join(tmpdir(),'r6-replay-')),principal={},player={};
let minute=0,action;
try{
for(let day=0;day<7;day++){
 const steps=rows.filter(r=>r.type==='step'&&Math.floor(r.minute/1440)===day);
 assert(steps.length>0);
 minute=day*1440;
 await withResidentShiftHost({directory,principal,playerPrincipal:player,worldId:'r6',ownerId:'owner',now:()=>1700000000000+minute*60000,pollMs:86400000,autonomy:{policy:async()=>({actionId:action})}},async h=>{
 const req=()=>({epoch:h.observe(player).epoch,id:crypto.randomUUID(),expectedVersion:h.observe(player).playerVersion});
 if(day===1)assert.equal((await h.coffee(player,req())).status,'verified');
 if(day===2){
  const before=structuredClone(h.observe(principal).autonomy.history);
  await h.pause(principal,{paused:true,epoch:req().epoch});
  await h.wake(principal);
  assert.deepEqual(h.observe(principal).autonomy.history,before);
  await h.walk(player,{...req(),place:'creation_studio'});
  await h.pause(principal,{paused:false,epoch:req().epoch});
 }
 let verified=0;
 for(const step of steps){
  if(step.minute<h.observe(principal).autonomy.next)continue;minute=step.minute;
  if(minute>=(day+1)*1440)break;
  action=step.action;
  await h.wake(principal);
  const event=h.observe(principal).autonomy.history.at(-1);
  assert.equal(event.status,'verified');verified++;
  assert.equal(event.minute,minute);
  assert.equal(event.action,action,'action at minute '+minute);
  if(step.status!=='verified')console.log('case',step.minute,action,event.action,event.status);
 }
 const a=h.observe(principal).autonomy;
 const expected=rows.find(r=>r.type==='end'&&r.day===day).snapshot;
 const economy=h.observe(player).economy;
 assert.equal(economy.stock,expected.player.stock);
 assert.equal(economy.balance,expected.player.balance);
 assert.equal(economy.lamp.ownerId,expected.player.lamp.ownerId);
 assert.equal(economy.lamp.installed,expected.player.lamp.installed);
 assert.equal(a.balance,expected.balance);
 assert.equal(a.piano?.sessions,expected.piano?.sessions);
 console.log('day',day+1,verified,a.balance,a.piano?.sessions);
 });
}
}finally{fs.rmSync(directory,{recursive:true,force:true})}