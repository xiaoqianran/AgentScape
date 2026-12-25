import * as z from 'zod/v4';
import {residentIds} from '../../district.js';

const id='agentscape.life.studio-meeting';
const stamp=z.int().min(0).max(Number.MAX_SAFE_INTEGER);
const schema=z.strictObject({dueAt:stamp,metAt:stamp.nullable()}).refine(s=>s.metAt===null||s.metAt>=s.dueAt);
export const studioMeetingCodec=Object.freeze({id,version:1,parse:v=>schema.parse(v)});
const spots=[[13.3,0,.7],[14.7,0,.7]];
const fail=code=>{throw Object.assign(Error(code),{code});};

// One authored appointment, no recurring backlog, offline navigation or automatic payment.
// The marker and the physical world are saved in the same project bundle.
export function studioMeeting(scene,now=Date.now){
  const read=()=>scene.extensionState.get(id);
  const state=()=>{
    const s=read();
    return !s?'none':s.metAt!==null?'met':now()<s.dueAt?'scheduled':'due';
  };
  const write=(s,expectedRevision)=>scene.extensionState.set(id,s,{required:true,expectedRevision});
  const present=i=>{
    const p=scene.actors().agents.find(a=>a.id===residentIds[i])?.position,t=spots[i];
    return p?.length===3&&Math.hypot(p[0]-t[0],p[2]-t[2])<.35&&Math.abs(p[1]-t[1])<1.25;
  };
  return {
    state,
    async schedule(){
      if(read())return;
      await write({dueAt:stamp.parse(now()+60000),metAt:null},scene.getRevision());
    },
    async attend(canContinue=()=>true){
      if(state()==='met')return;
      if(state()!=='due')fail('LIFE_MEETING_NOT_DUE');
      for(let i=0;i<residentIds.length;i++){
        if(!canContinue())fail('LIFE_MEETING_PAUSED');
        if(present(i))continue;
        const job=scene.interactActor({actor:residentIds[i],action:'navigate',position:[...spots[i]]});
        const done=await scene.waitJob(job.id);
        if(done.result?.verification?.status!=='verified'||!present(i))fail('LIFE_MEETING_NOT_ARRIVED');
      }
      if(!canContinue()||!present(0)||!present(1))fail('LIFE_MEETING_INCOMPLETE');
      const revision=scene.getRevision(),s=read();
      if(s.metAt===null)await write({...s,metAt:Math.max(now(),s.dueAt)},revision);
    }
  };
}
