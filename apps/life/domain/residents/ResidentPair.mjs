import {initial,opportunities} from './ResidentRuntime.mjs';
import {profileSchema} from './ResidentPlanner.mjs';
import {evaluate,resourcesOf} from './ResidentChoices.mjs';

export function prepare(saved, profile, minute, location, finance,{requireRestProof=false}={}) {
  const previous=saved??initial();
  const traits=previous.profile??profileSchema.parse(profile??{});
  const last=previous.history.at(-1);
  const energy=!requireRestProof&&last?.action==='rest'&&last.status==='verified'&&!last.rest&&location==='home'
    ? Math.min(100,previous.energy+40):previous.energy;
  const state={...previous,profile:traits,energy};
  const {day,calls,actions}=opportunities(state,minute,location,finance,traits);
  const ranked=evaluate(state,actions,minute,finance);
  const choice=ranked[0].action;
  const intent={day,calls,choice,agenda:[choice],ranked};
  return {state,intent,ready:!state.paused&&minute>=state.next};
}

// Never treat eligibility as consent. A shared action requires two independent
// first choices. On conflict each participant retains their own alternatives.
export function coordinate(pair, minute) {
  const proposals=pair.map(x=>x.ready?x.intent.ranked[0]:null);
  if(proposals[0]?.mutual&&proposals[0].action===proposals[1]?.action)
    return proposals.map(p=>p.action);
  const reserved=new Set();
  for(const {state} of pair){
    const last=state.history.at(-1);
    if(last?.minute!==minute||last.status!=='verified')continue;
    for(const resource of resourcesOf(last.action))reserved.add(resource);
  }
  const choices=[null,null];
  let first=Math.floor(minute/1440)%2;
  // Give the less recently served resident priority on a recurring conflict.
  const resources=proposal=>!proposal?[]:proposal.action?.startsWith('use:')?resourcesOf(proposal.action):proposal.resource?[proposal.resource]:[];
  const shared=resources(proposals[0]).find(resource=>resources(proposals[1]).includes(resource));
  if(shared){
    const [a,b]=pair.map(({state})=>state.history.findLast(e=>
      e.status==='verified'&&resourcesOf(e.action).includes(shared))?.minute??-1);
    if(a!==b)first=a<b?0:1;
  }
  for(const index of [first,1-first]){
    const {ready,intent}=pair[index];
    if(!ready)continue;
    const selected=intent.ranked.find(x=>!x.mutual&&resources(x).every(resource=>!reserved.has(resource)));
    if(!selected)continue;
    choices[index]=selected.action;
    for(const resource of resources(selected))reserved.add(resource);
  }
  return choices;
}
