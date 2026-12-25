// Policies are deliberately advisory. None of these functions edits a scene,
// plays a reply, identifies a person, or grants access to a media source.
const LABEL_THRESHOLD=.75;
const TASKS=[
  {id:'turn',method:'verify',clip:'turn',
    question:'Based on the complete clip, does it sound as if the speaker has finished their current turn?'},
  {id:'tone',method:'classify',clip:'tone',
    question:'What vocal delivery is most evident in this clip?',
    criteria:['calm','joyful','upset','other']},
  {id:'environment',method:'classify',clip:'environment',
    question:'Which of these sounds is most prominent in this clip?',
    criteria:['knocking','rain','footsteps','other']},
  ...['tts-a','tts-b'].map(id=>({id,method:'score',clip:id,
    question:'Rate the overall perceived clarity and naturalness of this speech sample.',
    criteria:['very poor','poor','fair','good','excellent'],scoreValues:[1,2,3,4,5]})),
  {id:'media',method:'classify',clip:'media',
    question:'What sound is most prominent in this approved media excerpt?',
    criteria:['speech','music','scene-noise','other']},
];
export const CLIP_IDS=Object.freeze(TASKS.map(({clip})=>clip));

function hint(id,answer){
  if(id==='turn')return answer.noul>=.85?'consider-reply':answer.noul<=.15?'continue-listening':'undecided';
  if(answer.type==='score')return 'review-candidate';
  if(answer.choice==='other'||answer.probabilities[answer.choice]<LABEL_THRESHOLD)return 'unknown';
  return 'review-label';
}

export async function runAudioPerception({client,clips,hearing,signal,firstRequest=true}){

  let firstRequestMs=null;
  const invoke=(method,request)=>client[method](request,{signal});
  for(const id of CLIP_IDS)if(!(clips?.[id] instanceof Uint8Array))throw new Error('AUDIO_EXAMPLE_MISSING_CLIP: '+id);
  if(firstRequest){
    const start=performance.now();
    await invoke('verify',{questionId:'warmup',question:TASKS[0].question,audio:[clips.turn]});
    firstRequestMs=performance.now()-start;
  }
  const start=performance.now();
  const report=await Promise.all(TASKS.map(async({id,method,clip,...request})=>{
    const spatial=id==='environment'||id==='media';
    const source=spatial?hearing?.[id]:undefined;
    if(spatial&&!source)return {id,status:'not-heard'};
    const result=await invoke(method,{questionId:id,...request,audio:[clips[clip]]});
    return {id,status:'decision',model:result.model,answer:result.answers[id],
      hint:hint(id,result.answers[id]),...(source&&{hearing:source})};
  }));

  const [a,b]=['tts-a','tts-b'].map(id=>report.find(row=>row.id===id)?.answer?.mapped_score);
  const suggestedTts=Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)>=.3
    ?a>b?'tts-a':'tts-b':null;
  return {firstRequestMs,followingRequestsMs:performance.now()-start,rows:report,
    tts:{suggestedForHumanReview:suggestedTts},actionsApplied:0};
}
