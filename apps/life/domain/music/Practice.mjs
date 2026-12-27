import * as z from 'zod/v4';
import {mountLifeMusicHall} from './LifeMusicHall.js';

const key=z.int().min(59).max(67),level=z.int().min(1).max(3);
const unit=z.number().min(0).max(1);
const note=z.strictObject({midi:key,velocity:unit,targetMm:z.number().positive(),peakMm:z.number().positive(),atMs:z.int().min(0).max(15000)});
const result=z.strictObject({day:z.int().nonnegative(),level,bpm:z.int().positive(),errorMm:z.number().nonnegative(),hits:z.int().nonnegative(),count:z.int().positive()});
export const skillSchema=z.strictObject({
  sessions:z.int().positive(),totalKeys:z.int().positive(),level,
  touch:z.array(unit).length(4),history:z.array(result).min(1).max(30),notes:z.array(note).min(1).max(12)
});
const round=n=>Math.round(n*1000)/1000;
const clamp=v=>Math.max(.05,Math.min(.98,v));
// Soft and accented target depths in millimetres, white then black.
const targets=[12.35,13.85,11.75,12.85];
const black=m=>[61,63,66].includes(m);
const group=(m,loud)=>Number(black(m))*2+Number(loud);
const error=n=>Math.abs(n.peakMm-n.targetMm);

export function lesson(skill){
  const level=skill?.level??1,last=skill?.history.at(-1);
  const weak=skill?.notes.filter(n=>error(n)>.15).sort((a,b)=>error(b)-error(a))[0];
  const repeat=last?.level===level&&Boolean(weak);
  return {level,bpm:[80,100,120][level-1]-(repeat?10:0),focus:repeat?weak.midi:null,
    previousErrorMm:last?.errorMm??null};
}

// A short technical drill. Correct the control input from measured peak travel,
// independently for each key colour and dynamic. No credit for a mere visit.
export async function rehearse(scene,resident,skill,day,run,targetId){
  const {level,bpm,focus}=lesson(skill);
  const pitches=[[60,62,64,65],[60,61,62,63,64,65],[59,60,61,62,63,64,65,66,67]][level-1];
  const touch=skill?.touch.slice()??[.6,.6,.6,.6],notes=[],corrections=[[],[],[],[]];
  const hall=mountLifeMusicHall(scene,{actorId:resident,id:targetId,motionOnly:true});
  let ticks=0;
  const stop=scene.subscribeSimulationStep(()=>ticks++);
  try{
    const drill=pitches.map((m,i)=>({m,loud:level===1?i%2===1:i%4===1||i%4===2}));
    if(focus!=null){
      const weak=skill.notes.find(n=>n.midi===focus&&error(n)>.15);
      drill.unshift({m:focus,loud:targets.indexOf(weak.targetMm)%2===1});
    }
    for(const [i,{m,loud}] of drill.entries()){
      while(ticks<Math.round(i*3600/bpm))scene.step();
      const index=group(m,loud),velocity=touch[index],targetMm=targets[index],start=ticks;
      await run({actor:resident,action:'invoke',target:targetId,name:'press_key',source:'project',args:{midi:m,velocity}});
      const proof=hall.read().lastPress;
      if(!proof?.released||proof.midi!==m||proof.revision!==i+1||!(proof.peak>=.006))
        throw Error('PIANO_PRACTICE_UNVERIFIED');
      const peakMm=round(proof.peak*1000);
      notes.push({midi:m,velocity,targetMm,peakMm,atMs:Math.round((start/60+proof.onset)*1000)});
      // Local travel sensitivity (mm per velocity unit) differs by key length.
      corrections[index].push((targetMm-peakMm)/(black(m)?2.1:3.34));
    }
  }finally{stop();hall.dispose();}
  for(const [i,values] of corrections.entries()){
    if(values.length)touch[i]=round(clamp(touch[i]+.8*values.reduce((a,b)=>a+b,0)/values.length));
  }
  const count=notes.length,hits=notes.filter(n=>error(n)<=.15).length;
  const summary={day,level,bpm,count,hits,errorMm:round(notes.reduce((sum,n)=>sum+error(n),0)/count)};
  return skillSchema.parse({sessions:(skill?.sessions??0)+1,totalKeys:(skill?.totalKeys??0)+count,
    level:hits===count?Math.min(3,level+1):level,touch,history:[...(skill?.history??[]).slice(-29),summary],notes});
}
