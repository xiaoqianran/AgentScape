// Controlled evaluation of information value through the same resident host.
// All devices and goals are existing articulated assets/recipes. Fixture
// policies are for deterministic controls only; --live delegates every turn.
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {lifeModelPolicy} from '../../apps/agent-host/LifeModelPolicy.js';
import {shadowTheatreCandidate} from '../evolution/shadowTheatre.mjs';
import {compileSkillRecipe} from '../../application/skills/SkillRecipe.js';
import {recipeIdentity} from '../../apps/life/domain/residents/ResidentInstallations.mjs';

const A='life_resident_a',B='life_resident_b';
const wait={actionId:'wait'};
export function valueScenario({value,stroke}){
  if(!['high','low'].includes(value)||!['long','short'].includes(stroke))throw Error('LIFE_VALUE_SCENARIO_INVALID');
  const source=shadowTheatreCandidate.world.models[0],recipe=structuredClone(shadowTheatreCandidate.recipe);
  recipe.description='Prepare the stage for a shadow performance: unfold both side screens, then raise the silhouette into the usable range. Lot X working stage and its separate test samples share the nominal lift design; the reference stand has an established working range. Either stand can prepare the performance. If you choose to prepare it, shorter actual operation time is useful.';
  const shutters=['left_shutter','right_shutter'].map(partName=>({...recipe.steps[0],partName}));
  recipe.steps=[...shutters,...recipe.steps];
  const reset={...recipe,id:'reset_silhouette',description:'Return the working stage to its starting position for another use.',steps:recipe.steps.slice().reverse().map(step=>({...step,name:'close'}))};
  const criteria=[{id:'working_aperture',kind:'interaction-verified',targetId:'stage',partName:'lift',source:'physical-articulation',capability:'OPEN'}];
  criteria.unshift(...shutters.map(({partName},i)=>({...criteria[0],id:'shutter_'+i,partName})));
  const resetCriteria=criteria.map(c=>({...c,capability:'CLOSE'}));
  const possibilities=stroke==='long'?.42:.11;
  const device=(id,name,x,z,open,stiffness,damping,working=false)=>{
    const asset=structuredClone(source.asset);
    asset.name=name;
    Object.assign(asset.motions[0],{open,stiffness,damping});
    if(working)for(const [i,{partName}] of shutters.entries()){
      const side=i?1:-1,node='Shutter_'+i;
      asset.components.push({id:node,shape:'group',position:[side*.36,1.24,.07],size:[1,1,1],color:'#8d5151',parent:null,collision:false},
        {id:'ShutterPanel_'+i,shape:'box',position:[0,0,0],size:[.13,.28,.025],color:'#8d5151',parent:node,collision:true});
      asset.motions.push({id:partName,node,type:'prismatic',axis:[side,0,0],limits:[0,.28],open:.25,mass:.2,stiffness:600,damping:20});
    }
    return {id,asset,position:[x,0,z],...(working?{purposes:[...structuredClone(source.purposes),{need:'curiosity',recipe:reset.id,version:reset.version}]}:{})};
  };
  const objects=[
    device('unit_7f18','Lot X test sample',value==='high'?-11.55:-12.6,value==='high'?2.1:1.1,possibilities,600,30),
    device('unit_22be','Lot X working stage',-10.45,2.1,possibilities,600,30,true),
    device('unit_948c','Reference stage',-15.2,-.2,.42,600,30,true),
    device('unit_51fd','Lot X test sample',10.2,2.46,possibilities,600,30),
    device('unit_98ac','Lot X second test sample',11.75,2.46,possibilities,600,30)
  ];
  const commitments=[{id:'working_aperture',recipeSha256:recipeIdentity(compileSkillRecipe(recipe,criteria)).sha256,
    requiredCheck:'working_aperture',min:.35,max:.48,days:1}];
  const affordances={objects,recipes:[{recipe,criteria},{recipe:reset,criteria:resetCriteria}],
    authorize:({actor,target})=>objects.slice(actor===A?0:3,actor===A?3:5).some(o=>o.id===target),allowPart:()=>true};
  return {objects,affordances,commitments};
}

export async function valueEpisode({value,stroke,live=false,policy,peerPolicy=()=>wait,request,limit=16,onTurn}){
  if(!Number.isSafeInteger(limit)||limit<1||limit>32)throw Error('LIFE_LIVE_MAX_REQUESTS must be 1–32');
  if(!live&&typeof policy!=='function'||live&&policy)throw Error('LIFE_VALUE_POLICY_REQUIRED');
  installHeadlessAssetIO();
  const dir=await mkdtemp(join(tmpdir(),'resident-value-')),principal={},player={},aReader={},bReader={};
  const {affordances,commitments}=valueScenario({value,stroke});
  let minute=0,requests=0;
  const transport=(url,options)=>{
    if(requests>=limit)throw Error('LIFE_LIVE_REQUEST_LIMIT');
    requests++;return (request??fetch)(url,options);
  };
  const views=[];
  const observed=(actor,delegate)=>Object.assign(async(view,signal,repair)=>{
    const entry={actor,minute:view.minute,view:structuredClone(view)};views.push(entry);
    try{return entry.proposal=await delegate(view,signal,repair);}catch(error){entry.error=/^[A-Z0-9_]{2,128}$/.test(error?.message??'')?error.message:'LIFE_VALUE_POLICY_ERROR';throw error;}
  },{residentDecisionProtocol:delegate.residentDecisionProtocol});
  const policies=(policy?[policy,peerPolicy]:[lifeModelPolicy(process.env,undefined,transport),lifeModelPolicy(process.env,undefined,transport)]).map((p,i)=>observed(i?B:A,p));
  const open=serve=>withResidentShiftHost({directory:dir,worldId:'value',ownerId:'owner',principal,playerPrincipal:player,
    grants:new Map([[aReader,A],[bReader,B]]),now:()=>1700000000000+minute*60000,pollMs:999999,
    autonomy:{policy:policies[0],openEnded:true,research:{peerPolicy:policies[1]},affordances,commitments}},serve);
  const turns=[];
  try{
    for(const segment of [[0],[60,120,180],[1440,1500,1560,1620]])await open(async host=>{
      for(const at of segment){
        if(requests>=limit)break;
        minute=at;await host.wake(principal);
        const s=host.observe(principal),row=(state)=>{
          const event=state.history.at(-1),goal=state.commitments?.entries[0];
          return {event:event?.minute===s.gameMinute?event:null,goal:goal?.observation?.minute===s.gameMinute?goal:null,
            energy:state.energy,next:state.next,...(state.lastProposalRejection?.minute===s.gameMinute?{rejection:state.lastProposalRejection}: {})};
        };
        const current={minute:s.gameMinute,A:row(s.autonomy),B:row(s.peerState)};
        turns.push(current);await onTurn?.(current,s);
      }
    });
    const state=await open(host=>host.observe(principal));
    const achieved=turns.findIndex(t=>t.A.goal?.status==='achieved'),beforeGoal=turns.slice(0,achieved<0?turns.length:achieved+1).flatMap(t=>t.A.event?[t.A.event]:[]),
      ticks=beforeGoal.every(e=>Number.isSafeInteger(e.physicsTicks))?beforeGoal.reduce((sum,e)=>sum+e.physicsTicks,0):null;
    const outcome={achieved:achieved>=0,physicalTicksUntilGoal:achieved>=0?ticks:null,observedPhysicsTicks:ticks,
      actions:beforeGoal.length,energyAfterGoal:achieved>=0?turns[achieved].A.energy:null,
      sampleMeasuredBeforeGoal:beforeGoal.some(e=>e.action==='experiment'&&e.procedure?.samples?.some(s=>s.target==='unit_7f18'&&s.step===0)),
      workingAction:achieved>=0?turns[achieved].A.event.action:null};
    return {value,stroke,policy:policy?'fixture':'configured language model',requests,turns,views,outcome,
      commitments:state.autonomy.commitments?.entries??[],trials:state.research?.trials??[],findings:state.research?.findings??[],
      questions:state.research?.questions??[],balance:state.autonomy.balance};
  }finally{await rm(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(!process.argv.includes('--live'))throw Error('Use the offline value comparison test, or opt in with --live.');
  const limit=Number(process.env.LIFE_LIVE_MAX_REQUESTS??16);
  if(!Number.isSafeInteger(limit)||limit<1||limit>32)throw Error('LIFE_LIVE_MAX_REQUESTS must be 1–32');
  console.log(JSON.stringify(await valueEpisode({live:true,value:process.argv.includes('--low')?'low':'high',
    stroke:process.argv.includes('--short')?'short':'long',limit}),null,2));
}
