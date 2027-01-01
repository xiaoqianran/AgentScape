import { requestTaskProposal } from './TaskModelClient.js';
import { createHash } from 'node:crypto';
import { taskDraftSchema } from './TaskSchema.js';
import { compileTaskSpec } from './TaskSpec.js';
import { validationDetails } from '../../application/skills/SkillInputContract.js';

const MAX_CHECKS=28;
const digits={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
function countInQuote(quote) {
  const numeric=quote.match(/\d{1,3}/);
  if(numeric)return Number(numeric[0]);
  const chinese=quote.match(/([一二两三四五六七八九十])(?=\s*[个颗只辆棵扇片层块根台座盏])/u);
  if(chinese)return digits[chinese[1]];
  const english=quote.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i);
  if(english)return ['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'].indexOf(english[1].toLowerCase())+1;
  return null;
}

// This lexical guard catches omissions, but cannot prove semantic completeness.
function sourceCoverage(prompt,requirements) {
  const covered=new Array(prompt.length).fill(false);
  for(const item of requirements){
    const start=prompt.indexOf(item.quote);
    for(let i=start;i<start+item.quote.length;i++)covered[i]=true;
  }
  const lead=prompt.match(/^(?:(?:请(?:你)?|帮我|给我|please)\s*)*(?:创建|建造|生成|制作|搭建|新建|create|build|generate|make)\s*/iu);
  const offset=lead?.[0].length||0;
  let meaningful=0,quoted=0;
  for(let i=offset;i<prompt.length;i++){
    if(!/[\p{L}\p{N}]/u.test(prompt[i]))continue;
    meaningful++;
    if(covered[i])quoted++;
  }
  return meaningful>0&&quoted/meaningful>=0.4;
}
const countMentions=prompt=>[...prompt.matchAll(/(\d{1,3}|[一二两三四五六七八九十])\s*[个颗只辆棵扇片层块根台座盏]/gu)]
  .map(match=>match[0]).filter(phrase=>countInQuote(phrase)>1);
const abilityMentions=prompt=>[...prompt.matchAll(/(?:可以|能够|可|能)\s*(?:打开|关闭|移动|旋转|摘取|采摘|驾驶|拾取|拿取|开关|操作)|\b(?:can|able to)\s+(?:open|close|move|rotate|pick|drive)\b/giu)]
  .map(match=>match[0]);
const inferredCapabilityState=key=>/(?:^|_)(?:count|amount|quantity|openable|movable|pickable|can|able|capability)(?:$|_)/i.test(key)
  || /(?:canOpen|canMove|canPick)/i.test(key);
const identity=check=>JSON.stringify(Object.fromEntries(
  Object.entries(check).filter(([key])=>key!=='id').sort(([a],[b])=>a.localeCompare(b))
));

/** Turn an untrusted model proposal into Host-owned, bounded acceptance criteria. */
export function buildTaskSpec(prompt,proposal,{baseline=compileTaskSpec(prompt)}={}) {
  const draft=taskDraftSchema.parse(proposal);
  if(draft.requirements.some(item=>!prompt.includes(item.quote)))
    throw new Error('TASK_SOURCE_QUOTE_MISMATCH');
  const checks=[],visualRequirements=[],unverifiable=[];
  const broadQuote=draft.requirements.some(item=>item.quote.length>24 && item.quote.length>=prompt.length*.7 && item.kind!=='unverifiable');
  const missingCounts=countMentions(prompt).filter(phrase=>!draft.requirements.some(item=>item.kind==='entity' && item.quote.includes(phrase) && countInQuote(item.quote)===item.count));
  const missingAbilities=abilityMentions(prompt).filter(phrase=>!draft.requirements.some(item=>item.kind==='action' && item.quote.includes(phrase)));
  if(draft.requirements.some(item=>item.kind==='entity' && countInQuote(item.quote)!=null && countInQuote(item.quote)!==item.count))
    throw new Error('TASK_COUNT_MISMATCH');
  const add=(kind,data)=>checks.push({
    id:'task-generated-'+String(checks.length+1).padStart(2,'0'),kind,...data
  });
  for(const item of draft.requirements){
    if(item.kind==='entity'){
      for(let n=1;n<=item.count;n++)add('object-exists',{
        targetId:item.count===1?item.targetId:item.targetId+'_'+String(n).padStart(2,'0')
      });
    }else if(item.kind==='relation')add('relation-exists',{
      subject:item.subject,predicate:item.predicate,object:item.object
    });
    else if(item.kind==='action')add('interaction-verified',{
      targetId:item.targetId,capability:item.capability.toUpperCase(),source:item.source
    });
    else if(item.kind==='state' && /(?:color|colour|material|texture|lighting|appearance|shader)/i.test(item.stateKey)) visualRequirements.push(item);
    else if(item.kind==='state' && inferredCapabilityState(item.stateKey)) unverifiable.push({...item,description:'State cannot replace observed entities or verified actions'});
    else if(item.kind==='state')add('state-equals',{
      targetId:item.targetId,stateKey:item.stateKey,value:item.value
    });
    else if(item.kind==='visual')visualRequirements.push(item);
    else unverifiable.push(item);
  }
  // Deterministic checks from the user's own text take precedence over model output.
  const merged=[],seen=new Set();
  for(const check of [...(baseline.template==='unclassified'?[]:baseline.requiredChecks),...checks]){
    const key=identity(check);
    if(seen.has(key))continue;
    seen.add(key);merged.push(check);
  }
  const countExceeded=merged.length>MAX_CHECKS;
  const reason=baseline.reason==='TASK_SPEC_COUNT_UNSUPPORTED'?'TASK_SPEC_COUNT_UNSUPPORTED'
    : countExceeded?'TASK_CRITERIA_LIMIT'
    : broadQuote || missingCounts.length || missingAbilities.length?'TASK_SPEC_REVIEW_REQUIRED'
    : !sourceCoverage(prompt,draft.requirements)?'TASK_SOURCE_COVERAGE_LOW'
    : !draft.complete || unverifiable.length || !merged.length?'TASK_SPEC_REVIEW_REQUIRED':null;
  return Object.freeze({
    schema:'agentscape.task-spec',schemaVersion:1,
    id:'task-'+createHash('sha256').update(prompt).digest('hex').slice(0,16),
    source:'model-proposal',template:'general',status:reason?'review-required':'ready',
    ...(reason?{reason}:{}),
    requiredChecks:countExceeded?[]:merged,
    requirements:draft.requirements,
    visual:{required:visualRequirements.length>0||baseline.visual.required,status:'not-evaluated'},
    compilation:{status:'parsed',complete:draft.complete,unverifiableCount:unverifiable.length,missingCountMentions:missingCounts.length,missingAbilityMentions:missingAbilities.length}
  });
}

// Reject errors in the proposal without conflating them with provider outages.
// Counts and quotes come from the original request, never from repairs.
function proposalDiagnostic(error){
  if(Array.isArray(error?.issues))return {reason:'TASK_COMPILER_SCHEMA_INVALID',issues:validationDetails(error)};
  const messages={
    TASK_SOURCE_QUOTE_MISMATCH:'Every quote must be an exact contiguous excerpt of the original request.',
    TASK_COUNT_MISMATCH:'The entity count disagrees with its quoted number. Preserve the requested number of objects.',
    TASK_COMPILER_RESPONSE_INVALID:'Return one complete JSON object matching the schema.',
    TASK_COMPILER_OUTPUT_TRUNCATED:'The final JSON was truncated. Return a complete compact object.',
    TASK_COMPILER_UNEXPECTED_TOOL_CALL:'This compiler accepts one data-only JSON proposal, not tool calls.'
  };
  return Object.hasOwn(messages,error?.message)?{reason:error.message,message:messages[error.message]}:null;
}

/** Fast path is one call. Only a rejected proposal may receive one correction,
 * within the original total deadline; provider failures are not retried.
 * A well-formed incomplete/unsupported interpretation stays review-required.
 */
export async function compileTaskSpecWithModel(prompt,{configuration={},signal,request=fetch,timeoutMs=configuration.taskCompilerTimeoutMs || 15000}={}) {
  const baseline=compileTaskSpec(prompt);
  if(baseline.status==='ready')return baseline;
  if(!configuration.baseUrl||!configuration.apiKey||!(configuration.taskCompilerModelId||configuration.modelId))return baseline;
  const deadline=Math.trunc(Math.min(60000,Math.max(1000,Number(timeoutMs)||15000)));
  const budget=AbortSignal.timeout(deadline),session=signal?AbortSignal.any([signal,budget]):budget;
  const started=Date.now(),attempts=[];
  let feedback,continuation=[],stop;
  const interrupted=new Promise((_,reject)=>{
    stop=()=>reject(session.reason);
    session.addEventListener('abort',stop,{once:true});
  });
  try{for(let round=1;round<=2;round++){
    let completion;
    try{
      // No extra network round after the original cancellation/deadline.
      if(session.aborted)throw new Error('aborted');
      const proposal=await Promise.race([interrupted,requestTaskProposal(prompt,{configuration,signal:session,request,
        timeoutMs:Math.max(1,deadline-(Date.now()-started)),feedback,continuation,
        onCompletion:value=>{completion=value;}})]);
      if(session.aborted)throw new Error('aborted');
      const result=buildTaskSpec(prompt,proposal,{baseline});
      return attempts.length?Object.freeze({...result,compilation:{...result.compilation,attempts}}):result;
    }catch(error){
      if(signal?.aborted)throw error;
      if(budget.aborted)return Object.freeze({...baseline,compilation:feedback?
        {status:'rejected',...feedback,attempts,repair:'timeout'}:{status:'unavailable',reason:'TASK_COMPILER_TIMEOUT'}});
      const problem=proposalDiagnostic(error);
      if(!problem)return Object.freeze({...baseline,compilation:feedback?
        {status:'rejected',...feedback,attempts,repair:'unavailable'}:{status:'unavailable',reason:'TASK_COMPILER_UNAVAILABLE'}});
      attempts.push(problem);
      if(round===2||deadline-(Date.now()-started)<1000)
        return Object.freeze({...baseline,compilation:{status:'rejected',...problem,attempts}});
      feedback=problem;
      // Keep the actual previous assistant output, not a synthesized object.
      // A huge/truncated reply may be too large to carry; the bounded diagnostic
      // and original request suffice, rather than violating the context limit.
      if(typeof completion?.content==='string'&&completion.content.length<=8000)
        continuation=[{role:'assistant',content:completion.content},
          {role:'user',content:'Return the full corrected JSON using the compiler diagnostic.'}];
    }
  }}finally{session.removeEventListener('abort',stop);}
}
