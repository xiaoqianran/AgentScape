import {createEvolutionCreator} from './EvolutionCreator.js';
import {approveSkillRecipeTrials,createIsolatedSkillTrialFactory} from '../../application/skills/SkillRecipeTrials.js';
import {installationApproval,installationDigest,installationLimit,installationPurpose,recipeIdentity} from '../life/domain/residents/ResidentInstallations.mjs';
import {bindInstallationEffect} from '../life/domain/residents/ResidentEffects.mjs';

// Only a trusted Node caller supplies the brief and independent acceptance plan.
// A visit grants one attempt sequence across host restarts, never publication rights.


const visits=new WeakMap();
export function createLifeStudioCreator(options, {allowedEnvironments, capabilities, criteria, cases}) {
  const create = createEvolutionCreator(options);
  const trial=options.exploreAlternatives?createEvolutionCreator({...options,maxAttempts:1}):null;
  const openTrial = createIsolatedSkillTrialFactory({allowedEnvironments});
  const plan = structuredClone({capabilities, criteria, cases});
  return async function propose({host, principal, id, summary, residentId, signal}) {
    signal?.throwIfAborted();
    const autonomous=id===undefined&&summary===undefined;
    const claim=autonomous?await host.claimResidentProblem(principal,residentId,typeof options.formGoal==='function'):null;
    if(autonomous&&!claim)return {status:'no-problem'};
    const visitMinute=autonomous?claim.visitMinute:await host.claimStudioVisit(principal);
    if(claim?.history){
      const goal=await options.formGoal({history:structuredClone(claim.history),signal});
      if(typeof goal!=='string'||!goal.trim()||goal.length>2000)return {status:'no-problem'};
      claim.summary=goal.trim();
    }
    const trigger=autonomous?{kind:'resident-observation',id:claim.id,summary:claim.summary}:{kind:'user-request',id,summary};
    const baseline=claim?.baseline;
    const bench=baseline&&await host.approvedInventionBench(principal,baseline.targets,baseline.reference);
    if(baseline&&!bench)return {status:'not-comparable',reason:'LIFE_INVENTION_BASELINE_UNAVAILABLE'};
    // An improvement trial uses the original physical test world, layouts and
    // criteria. Neither a renamed action nor a new easier specimen is a gain.
    const guard=data=>{
      for(const check of (bench?.criteria??plan.criteria)){
        if(check.source!=='physical-articulation')continue;
        const last=data?.recipe?.steps?.findLast(s=>s.slot===check.targetId&&s.partName===check.partName);
        if(last?.name?.toUpperCase()!==check.capability)throw Error('LIFE_FINAL_OPERATION_MISMATCH');
      }
      return data;
    };
    const request={...plan,...(options.requireFinalOperation?{prepareCandidate:guard}:{}),...(bench?{criteria:bench.criteria,cases:bench.cases,
      prepareCandidate:data=>{
        if(options.requireFinalOperation)guard(data);
        const r=data?.recipe,prior=bench.recipe;
        if(!r||!Array.isArray(r.steps)||r.steps.length>=baseline.steps||r.id===prior.id&&r.version===prior.version||
          JSON.stringify(r.slots)!==JSON.stringify(prior.slots))throw Object.assign(Error('LIFE_INVENTION_NOT_IMPROVED'),{code:'LIFE_INVENTION_NOT_IMPROVED'});
        const world=structuredClone(bench.world);
        for(const model of world.models)for(const purpose of model.purposes??[]){
          purpose.recipe=r.id;purpose.version=r.version;
        }
        return {schema:'agentscape.skill-candidate',schemaVersion:1,...data,world};
      }}:{}),openTrial,signal,trigger};
    const result=trial&&!bench?await compareTrials(trial,request,options):await create(request);
    if(bench&&result.status==='awaiting-approval')result.improvement={
      previous:baseline.reference,verifiedJobsBefore:baseline.steps,
      verifiedJobsAfter:result.report.candidate.recipe.steps.length,measure:'steps-on-approved-trial-layouts'};
    if(result.report)visits.set(result.report,{visitMinute,worldKey:host.observe(principal).worldKey});
    return {...result, visitMinute,...(claim?.history?{goal:claim.summary}:{})};
  };
}

// Trusted host adapter. Approval and runtime access are separate decisions.
// The target world supplies placement and recipient policy, never the proposal.
export const approveLifeObject=(report,options)=>approveObject(report,options,false);
// Compatibility for pre-purpose instrument proposals; new callers must declare
// the intended use inside the candidate that underwent independent trials.
export const approveLifeInstrument=(report,options)=>approveObject(report,options,true);
async function approveObject(report,{expectedDigest,authorize,allowUse,id,position,effect},legacy){
  const visit=visits.get(report);
  if(!visit||typeof allowUse!=='function'||typeof id!=='string'||!(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/).test(id)||
    !Array.isArray(position)||position.length!==3||!position.every(Number.isFinite))
    throw Error(legacy?'LIFE_INSTRUMENT_INVALID':'LIFE_CREATION_INVALID');
  const placement=[...position];
  const {recipe,criteria}=structuredClone(await approveSkillRecipeTrials(report,{expectedDigest,authorize}));
  const {slots}=recipe, models=report.candidate.world.models, multi=slots.length>1;
  if((multi&&legacy)||slots.length!==models.length||slots.length>installationLimit)
    throw Error(legacy?'LIFE_INSTRUMENT_UNSUPPORTED':'LIFE_CREATION_UNSUPPORTED');
  const ordered=slots.map(slot=>models.find(m=>m.id===slot));
  if(ordered.some(m=>m?.asset?.schema!=='agentscape.mechanical-draft'))throw Error('LIFE_CREATION_UNSUPPORTED');
  // Translation is the placement authority's only change to the tested assembly.
  const coordinates=m=>m.transform?.position??m.position??[0,0,0], anchor=coordinates(ordered[0]);
  if(multi&&slots.some(slot=>!criteria.some(c=>c.kind==='interaction-verified'&&c.targetId===slot)))
    throw Error('LIFE_CREATION_MEMBER_UNVERIFIED');
  const group=ordered[0].purposes?.[0]?.group,identity=recipeIdentity({recipe,criteria});
  const compiled={recipe,criteria};
  const entries=ordered.map((m,i)=>{
    const purposes=m.purposes,p=purposes?.[0];
    if((!p&&!legacy)||(p&&(purposes.length!==1||p.recipe!==recipe.id||p.version!==recipe.version||
      (multi?(!group||p.group!==group||p.slot!==slots[i]):p.slot!==undefined))))
      throw Error('LIFE_CREATION_PURPOSE_MISMATCH');
    const target=i===0?id:id+'_'+slots[i], at=coordinates(m).map((v,j)=>placement[j]+(v-anchor[j]));
    const approval=installationApproval.parse({schemaVersion:2,...visit,digest:report.digest,id:target,
      draftSha256:installationDigest(m.asset),recipe:identity,position:at,...(p?{need:p.need}:{}),
      ...(multi?{group:id,slot:slots[i]}:{})});
    const object={id:target,asset:structuredClone(m.asset),...(m.transform?{transform:{...structuredClone(m.transform),position:at}}:{position:at}),
      ...(m.level?{level:m.level}:{}),...(m.interactionPoints?{interactionPoints:structuredClone(m.interactionPoints)}:{}),
      purposes:[installationPurpose(approval)]};
    const effectPolicy=effect===undefined||i!==0?undefined:bindInstallationEffect(approval,effect,compiled);
    return freeze({approval,object,recipe:compiled,allowUse,effectPolicy,trialWorld:report.candidate.world,trialCases:report.trials.map(t=>t.case)});
  });
  return makeCatalogue(entries,!multi);
}

// Trusted host composition only. Each input is an actual, original approved
// adapter (or a previously composed catalogue), not its serializable fields.
// A recipe implementation is shared only at the same exact content/version.
export const composeLifeInstrumentCatalog=composeLifeObjectCatalog;
export function composeLifeObjectCatalog(adapters,transfer){
  if(!Array.isArray(adapters)||!adapters.length||adapters.length>installationLimit)
    throw Error('LIFE_INSTALLATION_LIMIT');
  return makeCatalogue(adapters.flatMap(readApprovedLifeCatalogue),false,transfer);
}
export function readApprovedLifeCatalogue(catalogue){
  const entries=approved.get(catalogue);
  if(!entries)throw Error('LIFE_INSTALLATION_PROOF_REQUIRED');
  return entries;
}

const approved=new WeakMap();
function freeze(value){
  if(value&&typeof value==='object'){
    for(const child of Object.values(value))freeze(child);
    Object.freeze(value);
  }
  return value;
}
function makeCatalogue(entries,single=false,transfer){
  // Existing objects outside this work may be explicitly granted for a peer's
  // own trial. No transfer policy can re-grant a denied installation.
  if(transfer&&['authorize','experiment','share'].some(k=>typeof transfer[k]!=='function'))
    throw Error('LIFE_INSTALLATION_TRANSFER_INVALID');
  if(!entries.length||entries.length>installationLimit)throw Error('LIFE_INSTALLATION_LIMIT');
  const recipients=new Map(),versions=new Map(),recipes=[],visitsSeen=new Map();
  const worldKey=entries[0].approval.worldKey;
  for(const entry of entries){
    const {approval:a}=entry,key=a.recipe.id+'@'+a.recipe.version,prior=versions.get(key);
    const visit=visitsSeen.get(a.visitMinute);
    if(a.worldKey!==worldKey||recipients.has(a.id)||(visit&&(!a.group||a.group!==visit.group||a.digest!==visit.digest))||prior&&prior!==a.recipe.sha256)
      throw Error('LIFE_INSTALLATION_CONFLICT');
    recipients.set(a.id,entry);visitsSeen.set(a.visitMinute,a);
    if(!prior){versions.set(key,a.recipe.sha256);recipes.push(entry.recipe);}
  }
  const catalogue=freeze({
    ...(single?{installation:entries[0].approval}:{installations:entries.map(e=>e.approval)}),
    objects:entries.map(e=>e.object),recipes,
    effectPolicies:entries.flatMap(e=>e.effectPolicy?[e.effectPolicy]:[]),
    ...(transfer?{share:transfer.share,experiment:transfer.experiment}:{}),
    authorize:query=>(recipients.get(query.target)?.allowUse??transfer?.authorize)?.(query)===true
  });
  approved.set(catalogue,Object.freeze([...entries]));
  return catalogue;
}

// One visit, shared attempt budget, same trusted cases. Only the incumbent can be installed.
async function compareTrials(trial,request,{maxAttempts=2,maxElapsedMs=175000,trialCost}){
  const signal=AbortSignal.any([AbortSignal.timeout(maxElapsedMs),...(request.signal?[request.signal]:[])]);
  const rounds=[],paths=new Map();
  for(let i=0;i<maxAttempts&&!signal.aborted;i++){
    const prior=[...paths.values()].map(r=>r.report.candidate.recipe.steps.map(s=>s.name).join(','));
    const trigger={...request.trigger};
    const reasons=rounds.at(-1)?.attempts?.at(-1)?.reasons??[];
    const hint=(prior.length?' Propose a distinct design or procedure for the same goal. Prior operations: '+JSON.stringify(prior):'')+
      (reasons.length?' Last trial rejected: '+reasons.join(', ')+'. Revise the design.':'');
    if(hint&&trigger.summary.length+hint.length<=2000)trigger.summary+=hint;
    const row=await trial({...request,trigger,signal});
    rounds.push(row);
    if(row.status!=='awaiting-approval')continue;
    const {world,recipe}=row.report.candidate;
    const key=installationDigest([world.models.map(m=>[m.asset?.components?.map(({shape,size,position})=>({shape,size,position}))??null,m.asset?.motions??null]),recipe.steps]);
    if(!paths.has(key))paths.set(key,row);
  }
  if(!rounds.length)signal.throwIfAborted();
  // Only independently verified candidates compete. An optional trusted plan
  // prices time, resource use or required process. Never trust a model's score.
  const ranked=[...paths].map(([key,row])=>{
    const steps=row.report.candidate.recipe.steps.length;
    const ticks=row.report.trials.reduce((sum,t)=>sum+t.ticks,0);
    const cost=trialCost?trialCost(row.report):ticks;
    if(!Number.isFinite(cost)||cost<0)throw Error('LIFE_INVALID_TRIAL_COST');
    return {key,row,cost,ticks,steps};
  }).sort((a,b)=>a.cost-b.cost||a.ticks-b.ticks||a.steps-b.steps||a.key.localeCompare(b.key));
  const winner=ranked[0]?.row??rounds.at(-1);
  const sum=k=>rounds.reduce((n,r)=>n+r.usage[k],0);
  return {...winner,attempts:rounds.flatMap(r=>r.attempts),
    usage:{...winner.usage,maxAttempts,calls:sum('calls'),measuredCalls:sum('measuredCalls'),
      totalTokens:rounds.every(r=>r.usage.totalTokens!=null)?sum('totalTokens'):null},
    paths:ranked.map(({row:{report},cost,ticks})=>({cost,ticks,digest:report.digest,steps:report.candidate.recipe.steps.length,
      cases:report.trials.map(t=>t.case.id)}))};
}
