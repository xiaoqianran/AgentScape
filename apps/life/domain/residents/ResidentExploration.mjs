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

const update={study:questionInput.nullable().optional(),intention:intention.nullable().optional()};
const variants={
  activity:z.strictObject({actionId:z.string(),brief:brief.optional(),...update}),
  move:z.strictObject({moveTo:point,rememberAs:name.optional(),...update}),
  experiment:z.strictObject({...tryProcedure,publish:predictionInput.optional(),revises:z.uuid().optional(),...update}),
  retest:z.strictObject({retest:z.uuid(),targets:reuseProcedure.targets,...update}),
  repeat:z.strictObject({...reuseProcedure,...update}),
  return_to:z.strictObject({returnTo:name,...update})
};
const proposal=z.union(Object.values(variants));

function oneOf(values){return values.length===1?z.literal(values[0]):z.union(values.map(value=>z.literal(value)));}
// This is the offered interface, not an authorization token. The executor
// still checks the same strict input, scope, current grants and live bindings.
export function openProposalTools(view){
  const e=view.exploration,r=e.research,tools=[];
  const origin=[...new Set([...(view.history??[]).filter(h=>h.status==='blocked'||h.action==='experiment'&&h.status==='verified').map(h=>h.minute),
    ...(r?.trials??[]).map(t=>t.minute),...(r?.goalOutcomes??[]).filter(o=>!o.met).map(o=>o.minute)].filter(at=>at<view.minute))];
  const study=origin.length?questionInput.extend({fromMinute:oneOf(origin)}).nullable().optional():z.null().optional();
  const common={intention:update.intention,...(r&&(origin.length||r.question)?{study}: {})};
  const offer=(name,description,shape)=>tools.push({name,description,schema:z.strictObject({...shape,...common})});
  offer('activity','Choose one listed actionId.',{actionId:z.enum(view.actions)});
  if(e.workshop&&view.actions.includes(e.workshop))offer('workshop','Request a private design trial, not a finding.',{actionId:z.literal(e.workshop),brief});
  offer('move','Move to [x,z] metres within exploration.bounds; rememberAs only saves a reached place.',{moveTo:z.array(z.number()).length(2),rememberAs:name.optional()});
  if(e.places?.length)offer('return_to','Return to a personally reached place.',{returnTo:z.enum(e.places.map(p=>p.name))});
  const visible=(e.visible??[]).filter(o=>o.operations?.length);
  if(visible.length){
    const ids=z.enum(visible.map(o=>o.id)),targets=z.array(ids).min(1).max(8);
    const ops=visible.flatMap(o=>o.operations);
    const steps=z.array(tryProcedure.trySteps.element.extend({target:ids,partName:z.enum([...new Set(ops.map(o=>o.partName))]),name:z.enum([...new Set(ops.map(o=>o.name))])})).min(1).max(16);
    const revisions=r?.findings.filter(f=>f.author===r.actor&&f.status==='disputed').map(f=>f.id)??[];
    const publish=r?.publication.open&&(r.question||origin.length)&&ops.some(o=>Number.isFinite(o.coordinate));
    offer('experiment','Try listed target/partName/name combinations; learnAs saves the verified steps. publish predicts signed net joint displacement across the sequence (metres or radians); requires learnAs and a grounded study.',{...tryProcedure,trySteps:steps,
      ...(publish?{publish:predictionInput.optional(),...(revisions.length?{revises:z.enum(revisions).optional()}:{})}:{})});
    if(e.procedures?.length)offer('repeat','Bind learned procedure slots to distinct compatible visible objects.',{repeat:z.enum(e.procedures.map(p=>p.name)),targets});
    const peer=r?.findings.filter(f=>f.author!==r.actor&&f.status!=='disputed').map(f=>f.id)??[];
    if(peer.length)offer('retest','Independently measure another author’s finding on different compatible objects; a miss disputes it.',{retest:z.enum(peer),targets});
  }
  return tools;
}

export function openDecision(view,value,procedures,book,history,reject=()=>null){
  const parsed=proposal.safeParse(value);
  if(!parsed.success){
    const kinds=Object.entries({activity:'actionId',move:'moveTo',experiment:'trySteps',repeat:'repeat',retest:'retest',return_to:'returnTo'})
      .filter(([,field])=>value&&Object.hasOwn(value,field));
    if(kinds.length!==1)return reject('Choose exactly one of actionId, moveTo, trySteps, repeat, retest, returnTo.');
    const schema=variants[kinds[0][0]],issue=schema.safeParse(value).error?.issues[0];
    const field=issue?.path[0];
    return reject(field&&Object.hasOwn(schema.shape,field)?'Invalid '+field+'; match its input schema.':
      'Unexpected fields; allowed inputs: '+Object.keys(schema.shape).join(', ')+'.');
  }
  const input=parsed.data;
  const change=input.intention===undefined?{}:{intention:input.intention};
  const research=view.exploration.research;
  if(input.study===null){
    if(!research)return reject('Study is unavailable in this round.');
    change.study=null;
  }else if(input.study){
    const study=research&&groundQuestion(input.study,history??[]);
    if(!study||study.origin.minute>=view.minute)return reject('study.fromMinute must cite your own earlier blocked action, actual experiment or measured goal gap.');
    change.study=study;
  }
  if(input.publish){
    if(!research?.publication.open)return reject('Publishing is unavailable in this round.');
    if(!input.learnAs)return reject('publish requires learnAs for the new procedure.');
    if(change.study===null||!change.study&&!research.question)return reject('publish requires a grounded research question: cite your earlier blocked action, measured goal gap or verified experiment with study, or omit publish.');
  }
  if(input.revises&&(!input.publish||!book?.findings.some(f=>f.id===input.revises&&f.counterexample&&f.demonstration.actor===research.actor)))return reject('revises must identify your own disputed finding and accompany publish.');
  if('retest' in input){
    const f=research&&book?.findings.find(f=>f.id===input.retest);
    if(!canRetest(f,research?.actor,input.targets))return reject('retest must use another author’s non-disputed finding and different targets.');
    const procedure=procedures?.prepare({repeat:f.id,targets:input.targets},[{name:f.id,steps:f.steps}],f.prediction);
    return procedure?{action:'experiment',procedure,retest:f.id,...change}:reject('Procedure unavailable: check current visible target, partName, operation, slot bindings and predicted joint.');
  }
  if('trySteps' in input||'repeat' in input){
    const procedure=procedures?.prepare(input,view.exploration.procedures,input.publish);
    return procedure?{action:'experiment',procedure,...(input.publish?{publish:input.publish}:{}),...(input.revises?{revises:input.revises}:{}),...change}:reject('Procedure unavailable: check current visible target, partName, operation, slot bindings and predicted joint.');
  }
  if('actionId' in input){
    if(!view.actions.includes(input.actionId))return reject('actionId is not currently offered.');
    if(input.brief&&input.actionId!==view.exploration.workshop)return reject('brief is only accepted for the offered workshop.');
    return {action:input.actionId,...(input.brief?{brief:input.brief}:{}),...change};
  }
  const target='moveTo' in input?input.moveTo:view.exploration.places.find(p=>p.name===input.returnTo)?.point;
  if(!target)return reject('returnTo must name a previously reached place.');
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
