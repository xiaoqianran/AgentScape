import * as z from 'zod/v4';
import {districtBounds,districtLocations} from '../../../../modules/world/content/lifeDistrictLayout.js';
import {proceduresSchema,tryProcedure,reuseProcedure,rememberProcedure} from './ResidentProcedures.mjs';
import {questionInput,predictionInput,groundQuestion,canRetest} from './ResidentResearch.mjs';
import {jobId} from './ResidentMemory.mjs';

const minute=z.int().nonnegative();
const text=limit=>z.string().trim().min(1).max(limit).regex(/^[^\u0000-\u001f\u007f]+$/u);
const name=text(48);
const axis=i=>z.number().finite().min(districtBounds.min[i]).max(districtBounds.max[i]);
const point=z.tuple([axis(0),axis(1)]);
const intention=z.strictObject({goal:text(240),note:text(360).optional()});
const placeLimit=12;
const place=z.strictObject({name,point,minute});
const brief=text(360);
const experiment=z.strictObject({brief,minute,status:z.enum(['requested','submitted','awaiting-approval','rejected','unavailable'])});
const horizontal=([x,,z])=>[x,z];
const map=districtLocations.map(({id,label,entrance})=>({id,label,entrance:horizontal(entrance)}));

// A name recalls a previously reached waypoint. It never reserves space,
// establishes ownership or certifies that a path still exists.
export const explorationSchema=z.strictObject({
  worldKey:z.uuid(),actorId:z.string().min(1).max(64),
  experiment:experiment.optional(),
  procedures:proceduresSchema.optional(),
  intention:intention.extend({since:minute,updated:minute}).refine(i=>i.since<=i.updated).optional(),
  places:z.array(place).max(placeLimit)
}).refine(x=>new Set(x.places.map(p=>p.name)).size===x.places.length);

export const journeySchema=z.discriminatedUnion('status',[
  z.strictObject({status:z.literal('verified'),target:point,position:z.tuple([z.number(),z.number()]),
    jobId:z.string().regex(jobId)}).refine(j=>Math.hypot(j.position[0]-j.target[0],j.position[1]-j.target[1])<=.35),
  z.strictObject({status:z.literal('blocked'),target:point})
]);

export function assertExplorationScope(state,scope){
  const data=state?.exploration;
  if(!data)return;
  if(!Number.isSafeInteger(scope?.gameMinute)||scope.gameMinute<0||
    data.worldKey!==scope.worldKey||data.actorId!==scope.actorId||
    data.intention?.updated>scope.gameMinute||data.experiment?.minute>scope.gameMinute||
    data.places.some(p=>p.minute>scope.gameMinute)||data.procedures?.some(p=>p.minute>scope.gameMinute))
    throw Error('LIFE_EXPLORATION_SCOPE_MISMATCH');
}

export function explorationView(state,scope,position){
  assertExplorationScope(state,scope);
  const {intention,places=[],experiment,procedures}=state.exploration??{};
  return {position:horizontal(position),bounds:districtBounds,map,places,
    ...(procedures?{procedures}:{}),
    ...(intention?{intention}:{}),...(experiment?{experiment}:{})};
}

const update={study:questionInput.optional(),intention:intention.nullable().optional()};
const proposal=z.union([
  z.strictObject({actionId:z.string(),brief:brief.optional(),...update}),
  z.strictObject({moveTo:point,rememberAs:name.optional(),...update}),
  z.strictObject({...tryProcedure,publish:predictionInput.optional(),revises:z.uuid().optional(),...update}),
  z.strictObject({retest:z.uuid(),targets:reuseProcedure.targets,...update}),
  z.strictObject({...reuseProcedure,...update}),
  z.strictObject({returnTo:name,...update})
]);

export function openDecision(view,value,procedures,book,history){
  const parsed=proposal.safeParse(value);
  if(!parsed.success)return null;
  const input=parsed.data;
  const change=input.intention===undefined?{}:{intention:input.intention};
  const research=view.exploration.research;
  if(input.study){
    const study=research&&groundQuestion(input.study,history??[]);
    if(!study||study.origin.minute>=view.minute)return null;
    change.study=study;
  }
  if(input.publish&&(!research?.publication.open||!input.learnAs||!change.study&&!research.question))return null;
  if(input.revises&&(!input.publish||!book?.findings.some(f=>f.id===input.revises&&f.counterexample&&f.demonstration.actor===research.actor)))return null;
  if('retest' in input){
    const f=research&&book?.findings.find(f=>f.id===input.retest);
    if(!canRetest(f,research?.actor,input.targets))return null;
    const procedure=procedures?.prepare({repeat:f.id,targets:input.targets},[{name:f.id,steps:f.steps}],f.prediction);
    return procedure?{action:'experiment',procedure,retest:f.id,...change}:null;
  }
  if('trySteps' in input||'repeat' in input){
    const procedure=procedures?.prepare(input,view.exploration.procedures,input.publish);
    return procedure?{action:'experiment',procedure,...(input.publish?{publish:input.publish}:{}),...(input.revises?{revises:input.revises}:{}),...change}:null;
  }
  if('actionId' in input){
    if(!view.actions.includes(input.actionId))return null;
    if(input.brief&&input.actionId!==view.exploration.workshop)return null;
    return {action:input.actionId,...(input.brief?{brief:input.brief}:{}),...change};
  }
  const target='moveTo' in input?input.moveTo:view.exploration.places.find(p=>p.name===input.returnTo)?.point;
  if(!target)return null;
  return {action:'explore',target:[...target],...('rememberAs' in input?{rememberAs:input.rememberAs}:{}),...change};
}

export function journeyResult(target,arrival){
  return arrival?{status:'verified',target,position:horizontal(arrival.position),jobId:arrival.jobId}
    :{status:'blocked',target};
}

// The policy owns its objective and notes. Only the executor supplies a journey.
export function advanceExploration(state,decision,event,scope){
  let previous=state.exploration;
  // An unclaimed brief expires with the visit that requested it.
  const pending=previous?.experiment;
  if(pending?.status==='requested'&&event.minute>pending.minute)
    previous={...previous,experiment:{...pending,status:'unavailable'}};
  if(!scope?.openEnded||decision.source!=='model')return previous;
  assertExplorationScope(state,scope);
  const {minute,journey}=event;
  const mark=journey?.status==='verified'&&decision.rememberAs;
  const submit=event.status==='verified'&&event.action==='creation_studio'&&decision.brief;
  const learn=event.procedure?.jobs&&decision.procedure?.learn;
  if(!mark&&!submit&&!learn&&decision.intention===undefined)return previous;
  let {intention,places=[],experiment,procedures}=previous??{};
  if(learn)procedures=rememberProcedure(procedures,learn,minute);
  if(submit)experiment={brief:decision.brief,minute,status:'requested'};
  if(decision.intention===null)intention=undefined;
  else if(decision.intention){
    const since=intention?.goal===decision.intention.goal?intention.since:minute;
    intention={...decision.intention,since,updated:minute};
  }
  if(mark){
    places=places.filter(p=>p.name!==mark);
    places.push({name:mark,point:journey.target,minute});
  }
  if(!intention&&!places.length&&!experiment&&!procedures)return;
  return {worldKey:scope.worldKey,actorId:scope.actorId,...(intention?{intention}:{}),
    ...(procedures?{procedures}:{}),
    ...(experiment?{experiment}:{}),places:places.slice(-placeLimit)};
}

// Correlate the private trial result with the one visit that reserved it.
// A provider response is never a publication, payment or completed objective.
export function experimentResult(state,visitMinute,result){
  const experiment=state?.exploration?.experiment;
  if(experiment?.status!=='submitted'||visitMinute!==experiment.minute)return;
  const matches=result?.visitMinute===visitMinute&&result.source?.problemId==='studio_'+state.exploration.actorId+'_'+visitMinute;
  const status=matches&&['awaiting-approval','rejected'].includes(result.status)?result.status:'unavailable';
  return {...state,exploration:{...state.exploration,experiment:{...experiment,status}}};
}
