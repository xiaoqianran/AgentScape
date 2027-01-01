// Offline policy for a real headless district. No model, credential or live save.
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {shadowTheatreCandidate} from '../evolution/shadowTheatre.mjs';

installHeadlessAssetIO();
const directory=await mkdtemp(join(tmpdir(),'open-resident-'));
const principal={};
const objects=['west','east'].map((id,i)=>({
  id,position:[-11.8+i*1.55,0,2.46],
  // Take the mechanism only. Neither its purpose nor its recipe is supplied.
  asset:structuredClone(shadowTheatreCandidate.world.models[0].asset)
}));
const affordances={objects,recipes:[],
  authorize:({actor,target})=>actor==='life_resident_a'&&objects.some(o=>o.id===target),
  allowPart:({partName})=>partName==='lift'};

function explorer({exploration,history}){
  const {visible,procedures=[],intention,position:[x,z],places}=exploration;
  const candidates=visible.filter(o=>o.operations?.length>=2).sort((a,b)=>a.position[0]-b.position[0]);
  if(!procedures.length&&candidates.length){
    const machine=candidates[0];
    const trySteps=machine.operations.map(op=>({target:machine.id,...op}));
    return {trySteps,learnAs:'发出信号',intention:{goal:'试试不同装置能不能发出相同的信号',note:machine.id}};
  }
  const other=candidates.find(o=>o.id!==intention?.note);
  if(other&&procedures.length)return {repeat:procedures[0].name,targets:[other.id]};
  // Move back, then face the mechanisms again. The view may change after a job.
  if(!places.length)return {moveTo:[x,Math.min(z+2.4,6)],rememberAs:'观察点'};
  if(history.at(-1)?.status==='blocked')return {returnTo:places[0].name};
  return {moveTo:[x,z-1.4]};
}

let minute=0;
const open=serve=>withResidentShiftHost({directory,principal,worldId:'lab',ownerId:'owner',
  now:()=>1700000000000+minute*60000,pollMs:999999,autonomy:{policy:explorer,openEnded:true,affordances}},serve);

async function turn(host){
  await host.wake(principal);
  const {autonomy}=host.observe(principal);
  const last=autonomy.history.at(-1);
  console.log('第 %d 分钟',minute,last.action,last.status,last.journey?.target??last.procedure?.jobs??'');
  minute=autonomy.next;
  return autonomy;
}

try{
  await open(async host=>{
    const {exploration}=await turn(host);
    if(!exploration?.procedures?.length)throw Error('No verified procedure');
    console.log('目标',exploration.intention.goal,'\n学会的操作',exploration.procedures[0]);
  });
  console.log('重新打开同一个世界');
  await open(async host=>{
    for(let n=0;n<5;n++){
      const a=await turn(host);
      const jobs=a.history.flatMap(e=>e.procedure?.jobs??[]);
      if(new Set(jobs).size===4){
        console.log('第二台装置验证完成，地标已保存',a.exploration.places);
        return;
      }
    }
    throw Error('No verified transfer');
  });
}finally{
  await rm(directory,{recursive:true,force:true});
}
