import {CLIP_IDS} from './scenarios.js';

// Test signals only: no third-party recording, music or real speech.
function makeWav(frequency){
  const samples=1600;
  const wav=new Uint8Array(44+samples*2);
  const view=new DataView(wav.buffer);
  const tag=(at,value)=>wav.set(new TextEncoder().encode(value),at);
  tag(0,'RIFF');view.setUint32(4,wav.length-8,true);tag(8,'WAVE');tag(12,'fmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);
  view.setUint16(34,16,true);tag(36,'data');view.setUint32(40,samples*2,true);
  for(let i=0;i<samples;i++)view.setInt16(44+i*2,Math.round(500*Math.sin(2*Math.PI*frequency*i/16000)),true);
  return wav;
}

export const fixtureClips=()=>Object.fromEntries(CLIP_IDS.map((id,i)=>[id,makeWav(150+i*37)]));

const MODEL='scripted-fixture-not-jev';
const SCORES={ 'tts-a':[.1,.2,.3,.3,.1], 'tts-b':[0,.1,.1,.2,.6] };
const CHOICES={
  tone:['calm',[.91,.03,.04,.02]],
  environment:['knocking',[.87,.05,.06,.02]],
  media:['speech',[.52,.38,.07,.03]],
};

export function createFixtureProvider(){
  let initializations=0;
  const sizes=[];
  const provider={
    async decide(items,{signal}={}){
      signal?.throwIfAborted();
      const results=items.map(({request})=>{
        const {task,question_id:id,criteria,score_values:values}=request;
        let answer;
        if(task==='noul')answer={type:'noul',noul:id==='warmup'?.9:.59};
        else if(task==='score'){
          const weights=SCORES[id];
          if(!weights)throw new Error('UNKNOWN_FIXTURE_SCORE');
          const indexed=entries=>Object.fromEntries(entries.map((value,i)=>[String(i),value]));
          answer={type:'score',score:weights.reduce((sum,p,i)=>sum+p*i,0),
            legend:indexed(criteria),probabilities:indexed(weights),mapped_score:weights.reduce((sum,p,i)=>sum+p*values[i],0),
            score_mapping:{values:indexed(values),formula:'mapped_score = sum(probabilities[i] * values[i])'}};
        }else{
          const [choice,weights]=CHOICES[id];
          const keys=Array.isArray(criteria)?criteria:Object.keys(criteria);
          answer={type:'choice',choice,probabilities:Object.fromEntries(keys.map((key,i)=>[key,weights[i]]))};
        }
        return {model:MODEL,answers:{[id]:answer}};
      });
      if(!initializations)initializations++;
      sizes.push(items.length);
      return {results};
    }
  };
  return {provider,stats:()=>({scriptedInitializations:initializations,batchSizes:[...sizes]})};
}
