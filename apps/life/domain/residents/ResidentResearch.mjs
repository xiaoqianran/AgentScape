// Bounded world notebook, not an authority or a catalogue of approved actions.
// The shared statement is deliberately narrow: an observed joint coordinate
// changed by a predicted amount after this executable recipe, in these trials.
import * as z from 'zod/v4';
import {sequence,procedureReceipt} from './ResidentProcedures.mjs';
import {goalObservationSchema,goalGap} from './ResidentCommitments.mjs';
import {jobId} from './ResidentMemory.mjs';
import {residentIds} from '../../district.js';

const provisionalLimit=8,bookLimit=32,trialLimit=16,actor=z.enum(residentIds),minute=z.int().nonnegative();
const line=n=>z.string().trim().min(1).max(n).regex(/^[^\u0000-\u001f\u007f]+$/u);
export const questionInput=z.strictObject({fromMinute:minute,question:line(240)});
export const predictionInput=z.strictObject({step:z.int().min(0).max(15),joint:z.enum(['prismatic','revolute']),
  minDelta:z.number().finite().refine(n=>Math.abs(n)>=0.001)});
const focus=z.strictObject({actor,minute,question:line(240),
  origin:z.strictObject({minute,action:line(4096),status:z.enum(['blocked','verified']),steps:sequence.optional(),
    jobs:z.array(z.string().regex(jobId)).min(1).max(16).optional(),samples:procedureReceipt.shape.samples,physicsTicks:procedureReceipt.shape.physicsTicks,reason:procedureReceipt.shape.reason,goal:goalObservationSchema.optional(),point:z.tuple([z.number().finite(),z.number().finite()]).optional()})});
const witness=z.strictObject({actor,minute,targets:z.array(line(256)).min(1).max(8),jobs:z.array(z.string().regex(jobId)).min(1).max(16),
  before:z.number().finite(),after:z.number().finite()});
const finding=z.strictObject({id:z.uuid(),revises:z.uuid().optional(),name:line(48),question:focus,steps:sequence,prediction:predictionInput,
  demonstration:witness,replication:witness.optional(),counterexample:witness.optional()});
const delta=(p,e)=>{
  const d=e.after-e.before;
  return p.joint==='revolute'?Math.atan2(Math.sin(d),Math.cos(d)):d;
};
const holds=(p,e)=>p.minDelta<0?delta(p,e)<=p.minDelta:delta(p,e)>=p.minDelta;
const witnesses=f=>[f.demonstration,f.replication,f.counterexample].filter(Boolean);
const disjoint=(a,b)=>a.every(v=>!b.includes(v));
const unique=a=>new Set(a).size===a.length;
const tested=f=>Boolean(f.replication||f.counterexample);
// The active notebook lives inside the host's bounded atomic checkpoint.
// Only untested notes rotate. An independent result (including a refutation)
// is never evicted to admit another claim, even after reopening the world.
function retained(rows){
  const count=rows.filter(tested).length;
  const slots=Math.max(0,Math.min(provisionalLimit,bookLimit-count));
  const recent=slots?new Set(rows.filter(f=>!tested(f)).slice(-slots)):new Set();
  return rows.filter(f=>tested(f)||recent.has(f));
}
const publicationOpen=book=>(book?.findings??[]).filter(tested).length<bookLimit;
const status=f=>f.counterexample?'disputed':f.replication?'reproduced':'candidate';
const goodOrigin=({origin:o,minute:at})=>o.minute<at&&(o.goal?
  o.status==='verified'&&!o.jobs&&!o.steps&&!o.samples&&!o.reason&&o.goal.minute===o.minute&&o.goal.action===o.action&&goalGap(o.goal):
  o.status==='blocked'?!o.jobs&&!o.samples:o.action==='experiment'&&!!o.jobs&&procedureReceipt.safeParse({steps:o.steps,jobs:o.jobs,...(o.samples?{samples:o.samples}:{}),...(o.reason?{reason:o.reason}:{})}).success);
const trial=z.strictObject({actor,minute,receipt:procedureReceipt});
const assessment=z.strictObject({actor,minute,prediction:predictionInput,outcome:z.enum(['met','missed','inconclusive']),delta:z.number().finite().optional()})
  .refine(t=>(t.outcome==='inconclusive')===(t.delta===undefined));
export const researchBook=z.strictObject({worldKey:z.uuid(),questions:z.array(focus).max(residentIds.length),
  lastTests:z.array(assessment).max(residentIds.length).optional(),trials:z.array(trial).max(trialLimit*residentIds.length).optional(),findings:z.array(finding).max(bookLimit)}).refine(b=>{
  if(retained(b.findings).length!==b.findings.length||!unique((b.lastTests??[]).map(t=>t.actor))||!unique(b.questions.map(q=>q.actor))||!unique(b.findings.map(f=>f.id))||!b.questions.every(goodOrigin))return false;
  if(residentIds.some(id=>(b.trials??[]).filter(t=>t.actor===id).length>trialLimit)||
    !unique((b.trials??[]).map(t=>t.actor+':'+t.minute))||!unique((b.trials??[]).flatMap(t=>t.receipt.jobs??[])))return false;
  const jobs=[];
  for(const f of b.findings){
    const prior=f.revises&&b.findings.find(old=>old.id===f.revises);
    if(f.revises===f.id||prior&&(!prior.counterexample||prior.demonstration.actor!==f.demonstration.actor||prior.counterexample.minute>f.demonstration.minute))return false;
    const d=f.demonstration,peers=witnesses(f).slice(1),slots=new Set(f.steps.map(s=>s.slot)).size;
    if(!goodOrigin(f.question)||f.question.actor!==d.actor||f.question.minute>d.minute||f.prediction.step>=f.steps.length||!holds(f.prediction,d)||
        peers.some(e=>e.actor===d.actor||e.minute<d.minute||!disjoint(d.targets,e.targets))||
        f.replication&&!holds(f.prediction,f.replication)||f.counterexample&&holds(f.prediction,f.counterexample)||
        f.replication&&f.counterexample&&f.counterexample.minute<f.replication.minute)return false;
    for(const w of witnesses(f)){
      if(w.targets.length!==slots||!unique(w.targets)||w.jobs.length!==f.steps.length)return false;
      jobs.push(...w.jobs);
    }
  }
  return unique(jobs);
});
export function validateResearch(book,worldKey,now){
  if(book&&(book.worldKey!==worldKey||!researchBook.safeParse(book).success||
    (book.lastTests??[]).some(t=>t.minute>now)||(book.trials??[]).some(t=>t.minute>now)||book.questions.some(q=>q.minute>now)||book.findings.some(f=>witnesses(f).some(w=>w.minute>now))))
    throw Error('LIFE_RESEARCH_CHECKPOINT_INVALID');
}
const card=f=>({id:f.id,...(f.revises?{revises:f.revises}:{}),
  name:f.name,steps:f.steps,prediction:f.prediction,author:f.demonstration.actor,status:status(f),
  observedDeltas:witnesses(f).map(w=>delta(f.prediction,w))});
// The world's read-only catalogue includes withdrawal notices for previously
// reproduced findings. Candidates have a reviewer channel, not a public badge.
export const worldKnowledge=book=>(book?.findings??[]).filter(f=>f.replication).map(card);
// Own recent experimental measurements and observed goal outcomes survive
// ordinary history rotation. These are observations, not choices or rewards.
// Keep the context bounded and give different target bindings a chance to
// remain comparable rather than flooding it with repetitions of one trial.
const trialKey=receipt=>JSON.stringify([receipt.steps,(receipt.samples??[]).map(s=>s.target)]);
function recentTrials(book,actor){
  const seen=new Map(),selected=[];
  for(const t of (book?.trials??[]).filter(t=>t.actor===actor).slice().reverse()){
    const key=trialKey(t.receipt);
    const prior=seen.get(key)??0;
    if(prior>=2)continue;seen.set(key,prior+1);selected.push(t);
    if(selected.length===8)break;
  }
  return selected.reverse();
}
const goalOutcomes=state=>(state?.commitments?.entries??[]).flatMap(e=>e.observation?[{id:e.id,...e.observation}]:[]);
export function researchView(book,actor,privateNotes=false,state){
  const q=privateNotes&&book?.questions.find(q=>q.actor===actor),last=privateNotes&&book?.lastTests?.find(t=>t.actor===actor);
  const trials=privateNotes?recentTrials(book,actor).map(t=>({minute:t.minute,status:t.receipt.jobs?'verified':'blocked',
    steps:t.receipt.steps,...(t.receipt.physicsTicks!==undefined?{physicsTicks:t.receipt.physicsTicks}:{}),...(t.receipt.reason?{reason:t.receipt.reason}:{}),...(t.receipt.samples?{samples:t.receipt.samples.map(s=>({...s,delta:delta(s,s)}))}:{})})):[];
  const outcomes=privateNotes?goalOutcomes(state).map(({job,...o})=>({...o,met:!goalGap(o)})):[];
  return {actor,publication:{open:publicationOpen(book),capacity:bookLimit,untestedWindow:provisionalLimit},...(q?{question:q.question,origin:{minute:q.origin.minute,action:q.origin.action,status:q.origin.status,
      ...(q.origin.samples?{samples:q.origin.samples}:{}),...(q.origin.physicsTicks!==undefined?{physicsTicks:q.origin.physicsTicks}:{}),...(q.origin.reason?{reason:q.origin.reason}:{}),
      ...(q.origin.goal?{goal:Object.fromEntries(Object.entries(q.origin.goal).filter(([key])=>key!=='job'))}:{})},since:q.minute}:{}),
    ...(last?{lastTest:last}:{}),...(trials.length?{trials}:{}),...(outcomes.length?{goalOutcomes:outcomes}:{}),
    findings:(book?.findings??[]).map(card)};
}

// The host selects precisely the same private evidence which can appear in
// the policy's view. Older trials remain historical data, never a grant.
export function researchSources(book,actor,state){
  const goals=goalOutcomes(state).filter(goalGap).map(({id,...goal})=>({minute:goal.minute,action:goal.action,status:'verified',goal}));
  const trials=recentTrials(book,actor).map(t=>({minute:t.minute,action:'experiment',status:t.receipt.jobs?'verified':'blocked',procedure:t.receipt}));
  return [...goals,...trials,...(state?.history??[])];
}

// Validate against the host's view/history, never a response-provided receipt.
export function groundQuestion(input,history){
  const e=history.find(e=>e.minute===input.fromMinute&&
    (e.status==='blocked'||e.action==='experiment'&&e.status==='verified'||
      e.goal&&goalObservationSchema.safeParse(e.goal).success&&goalGap(e.goal)));
  return e?{question:input.question,origin:{minute:e.minute,action:e.action,status:e.status,
    ...(e.goal?{goal:e.goal}:{}),
    ...(e.journey?{point:e.journey.target}:{}),...(e.procedure?{steps:e.procedure.steps,...(e.procedure.jobs?{jobs:e.procedure.jobs}:{}),...(e.procedure.samples?{samples:e.procedure.samples}:{}),...(e.procedure.physicsTicks!==undefined?{physicsTicks:e.procedure.physicsTicks}:{}),...(e.procedure.reason?{reason:e.procedure.reason}:{})}:{})}}:null;
}
export function canRetest(f,actor,targets){
  return !!f&&f.demonstration.actor!==actor&&!f.counterexample&&disjoint(f.demonstration.targets,targets);
}
export function recordResearch(previous,worldKey,actor,at,decision){
  const study=decision.study,hasStudy=Object.hasOwn(decision,'study'),publication=decision.publish,ref=decision.retest;
  if(!hasStudy&&!publication&&!ref&&!decision.receipt)return previous;
  let questions=previous?.questions??[],findings=previous?.findings??[],trials=previous?.trials;
  if(hasStudy)questions=[...questions.filter(q=>q.actor!==actor),...(study?[{actor,minute:at,...study}]:[])];
  if(decision.receipt){
    const own=(trials??[]).filter(t=>t.actor===actor),key=trialKey(decision.receipt);
    // Keep two recent outcomes per actual binding and sequence so repeated
    // failures/successes cannot immediately erase every different comparison.
    const last=own.findLast(t=>trialKey(t.receipt)===key);
    const diverse=own.filter(t=>trialKey(t.receipt)!==key||t===last);
    trials=[...(trials??[]).filter(t=>t.actor!==actor),...diverse.slice(-(trialLimit-1)),{actor,minute:at,receipt:decision.receipt}];
  }
  const question=questions.find(q=>q.actor===actor);
  const m=decision.procedure?.measurement(), jobs=decision.receipt?.jobs;
  let lastTests=previous?.lastTests;
  const prediction=publication??findings.find(f=>f.id===ref)?.prediction;
  if(prediction){
    const measured=!!(m&&jobs);
    lastTests=[...(lastTests??[]).filter(t=>t.actor!==actor),{actor,minute:at,prediction,
      outcome:measured?holds(prediction,m)?'met':'missed':'inconclusive',...(measured?{delta:delta(prediction,m)}:{})}];
  }
  if(m&&jobs){
    const w={actor,minute:at,...m,jobs};
    if(publication&&question&&publicationOpen(previous)&&holds(publication,w)){
      findings=[...findings,{id:crypto.randomUUID(),...(decision.revises?{revises:decision.revises}:{}),name:decision.procedure.learn.name,steps:decision.receipt.steps,
        question,prediction:publication,demonstration:w}];
    }else if(ref){
      findings=findings.map(f=>{
        if(f.id!==ref||!canRetest(f,actor,m.targets))return f;
        const field=holds(f.prediction,w)?'replication':'counterexample';
        return f[field]?f:{...f,[field]:w};
      });
    }
  }
  const next={worldKey,questions,findings:retained(findings),...(lastTests?{lastTests}:{}),...(trials?{trials}:{})};
  validateResearch(next,worldKey,at);
  return next;
}
