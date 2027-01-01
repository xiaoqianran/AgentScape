// The clock and the model share one job driver and the same physical arrival test.
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {residentIds,destinations} from '../../district.js';

const fail=code=>{throw Object.assign(new Error(code),{code});};
const SHIFT='Studio opening shift', BREAK='Home break arrival', MEETING='Studio rendezvous';
export const labels=Object.freeze({shift:SHIFT,break:BREAK,meeting:MEETING});
const positions=[[13.3,0,.7],[14.7,0,.7]], home=[[-7.6,0,.7],[-6.4,0,.7]];

export const destination=Object.fromEntries(destinations.map(([id,,position])=>[id,position]));
// Leave clearance for the player at x=-7 and the navigation arrival tolerance.
const stops={...destination,home:[-8.45,0,.7]};
// Do not send A into an occupied arrival marker. Keep the same room
// identity when another actor moves away during a decision.
const side=Object.fromEntries(Object.entries(stops).map(([id,[x,y,z]])=>[id,[x-1.45,y,z]]));
const peerHome=[-5.55,0,.7];
const occupied=(poses,point,actor)=>Object.entries(poses).some(([id,p])=>id!==actor&&Math.hypot(p[0]-point[0],p[2]-point[2])<1.05);

export function districtLocation(poses,who,duo){
  return Object.keys(stops).find(id=>near(poses[who],stops[id])||near(poses[who],side[id])||
    (duo&&id==='home'&&near(poses[who],peerHome)))??'street';
}

export function residentDestination(poses,resident,state,a,duo){
  let target=a==='stroll'?[poses[resident][0]<0?3:-3,0,2.8]:stops[a];
  if(duo&&a==='home'){
    const preferRight=resident===residentIds[1];
    const retry=state.history.at(-1)?.status==='blocked';
    target=preferRight!==retry?peerHome:stops.home;
    if(occupied(poses,target,resident))target=target===peerHome?stops.home:peerHome;
  }
  if(side[a]&&occupied(poses,target,resident)&&!occupied(poses,side[a],resident))target=side[a];
  return target;
}

export const isShift=e=>e.kind==='physical'&&Object.values(labels).includes(e.label)&&residentIds.includes(e.residentId);

export const near=(position,target)=>Math.hypot(position[0]-target[0],position[2]-target[2])<=.35&&
  Math.abs(position[1]-target[1])<=1.25;
export const spot=(id,label)=>(label===BREAK?home:positions)[residentIds.indexOf(id)];

export async function runJob(scene,id,maxSteps,{allowUnverified=false}={}){
  let done,steps=0;
  scene.waitJob(id).then(job=>{done={job};},error=>{done={error};});
  try{
    while(!done&&steps<maxSteps){
      scene.step();if(++steps%12===0)await yieldTurn();else await Promise.resolve();
    }
    if(!done)fail('LIFE_SHIFT_STEP_LIMIT');
  }finally{
    if(!done&&scene.getLifecycleState()==='executing'){
      scene.cancelJob(id);
      // Only this host's job exists. Drain cooperative cancellation so close
      // does not race the actor cohort's rollback/release of its mutation lane.
      for(let i=0;!done&&scene.getLifecycleState()==='executing'&&i<240;i++){
        scene.step();await yieldTurn();
      }
      if(scene.getLifecycleState()==='executing')fail('LIFE_SHIFT_CANCEL_UNSETTLED');
    }
  }
  if(done?.error)throw done.error;
  if(!allowUnverified&&done?.job?.result?.verification?.status!=='verified')fail('LIFE_SHIFT_UNVERIFIED');
  return {jobId:id,steps};
}
export async function navigate(scene,residentId,target,maxSteps){
  const job=await runJob(scene,scene.interactActor({actor:residentId,action:'navigate',position:[...target]}).id,maxSteps);
  const position=scene.inspectPhysics({id:residentId}).position;
  if(!near(position,target))fail('LIFE_SHIFT_NOT_ARRIVED');
  return {residentId,...job,position:[...position]};
}

export async function arrive(scene,event,maxSteps){
  const a=await navigate(scene,event.residentId,spot(event.residentId,event.label),maxSteps);
  let peer,steps=a.steps,position=a.position;
  if(event.label===MEETING){
    const other=residentIds.find(id=>id!==event.residentId);
    const b=await navigate(scene,other,spot(other,event.label),maxSteps);
    position=[...scene.inspectPhysics({id:event.residentId}).position];
    if(!near(position,spot(event.residentId,event.label))||
        !near(b.position,spot(other,event.label)))fail('LIFE_SHIFT_NOT_TOGETHER');
    peer={residentId:other,position:b.position,jobId:b.jobId};steps+=b.steps;
  }
  return {id:event.id,residentId:event.residentId,status:'verified',jobId:a.jobId,position,steps,...(peer?{peer}:{})};
}
