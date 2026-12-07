import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {cpus} from 'node:os';
import {createSession} from '../../../application/createSession.js';
import {createAssetModule} from '../../../modules/asset/AssetModule.js';
import {createBlankWorld} from '../../../modules/world/content/blankWorld.js';
import {ObjectStore} from '../../../modules/world/runtime/ObjectStore.js';
import {WorldNpcSystem} from '../../../modules/world/runtime/WorldNpcSystem.js';

const targets=['marker_a','marker_b','marker_c','marker_d'];
const actorId=i=>'observer_'+String(i).padStart(4,'0');
const config={goal:{kind:'survey',targetIds:targets},intervalTicks:6,memoryTicks:216000};
const tierAt=i=>i<8?'foreground':i<32?'normal':'background';
const configure=(world,count,mode,restore=false)=>{
  for(let i=0;i<count;i++){
    const actor=actorId(i),policy={...config,...(mode==='tiered'?{scheduling:{kind:'priority',tier:tierAt(i)}}:{})};
    if(restore)world.npcs.restore(actor,{config:policy,cursor:0,delay:0,memory:null,memories:[],outcome:'idle'});
    else world.npcs.command({operation:'set',actorId:actor,config:policy});
  }
};
const rounded=value=>Number(value.toFixed(4));
const p95=values=>rounded([...values].sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1]);
function measure(world,count,step,{scope,ticks=600,mode="uniform",round=0}){
  const canSee=world.agents.canSee.bind(world.agents);
  const counts=new Map(),gaps=[],groupGaps={foreground:[],normal:[],background:[]},last=new Map(),samples=[];
  let calls=0,visible=0,tick=-60,maxPerTick=0;
  world.agents.canSee=(id,target,options)=>{
    const result=canSee(id,target,options);
    if(tick>=0){
      counts.set(id,(counts.get(id)||0)+1);calls++;
      if(last.has(id)){const gap=tick-last.get(id);gaps.push(gap);groupGaps[tierAt(Number(id.slice(-4)))].push(gap);}
      last.set(id,tick);if(result.visible)visible++;
    }
    return result;
  };
  try{
    for(;tick<0;tick++)step();
    for(;tick<ticks;tick++){
      const before=calls,start=performance.now();step();
      samples.push(performance.now()-start);
      maxPerTick=Math.max(maxPerTick,calls-before);
    }
    const visits=Array.from({length:count},(_,i)=>counts.get(actorId(i))||0);
    assert.ok(maxPerTick<=4,'Exceeded NPC decision budget');
    assert.ok(visits.every(value=>value>0),'Starvation within measurement window');
    if(mode==='uniform')assert.ok(Math.max(...visits)-Math.min(...visits)<=1,'Unfair scheduling');
    const groups={};
    for(const tier of ['foreground','normal','background']){
      const members=visits.filter((_,i)=>tierAt(i)===tier);
      if(!members.length)continue;
      groups[tier]={actors:members.length,actualHz:rounded(members.reduce((a,b)=>a+b,0)/members.length/(ticks/60)),
        minDecisions:Math.min(...members),maxDecisions:Math.max(...members),gapP95Ticks:groupGaps[tier].length?p95(groupGaps[tier]):null};
    }
    if(mode==='tiered')assert.ok(groups.foreground.actualHz>groups.normal.actualHz&&groups.normal.actualHz>groups.background.actualHz,'Priority inversion');
    return {scope,mode,round,groups,actors:count,targets:targets.length,ticks,decisions:calls,visible,requestedIntervalTicks:config.intervalTicks,
      actualPerActorHz:rounded(calls/count/(ticks/60)),minDecisionsPerActor:Math.min(...visits),maxDecisionsPerActor:Math.max(...visits),
      maxDecisionsPerTick:maxPerTick,observedGapP95Ticks:p95(gaps),cpuStepP95Ms:p95(samples),cpu:cpus()[0].model,node:process.version};
  }finally{world.agents.canSee=canSee;}
}
async function real(count,{mode="uniform",ticks=600,round=0}={}){
  const session=createSession(null,{environmentFactory:()=>createBlankWorld({id:'npc-survey-benchmark'}),
    assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null})});
  const {world}=session;
  try{
    await world.init();
    for(let i=0;i<targets.length;i++)await world.spawn('cup',{id:targets[i],position:[i%2===0?-2:2,.2,i<2?-2:2]});
    for(let i=0;i<count;i++){
      const angle=i*2*Math.PI/count;
      await world.spawn('agent',{id:actorId(i),position:[9*Math.cos(angle),0,9*Math.sin(angle)]});
    }
    configure(world,count,mode);
    return measure(world,count,()=>assert.ok(!world.simulation.step().skipped),{scope:'real Runtime + Rapier + physical sight; no rendering or LLM',mode,ticks,round});
  }finally{session.scene.close();world.dispose();}
}
function isolated(count,{mode="uniform",ticks=1200,round=0}={}){
  const store=new ObjectStore();
  const actor={manifest:{type:'agent',actions:['navigate']},active:true};
  for(const targetId of targets)store.add(targetId,{active:true});
  for(let i=0;i<count;i++)store.add(actorId(i),structuredClone(actor));
  const world={store,ready:true,assertWritable:()=>{},locomotion:{isBusy:()=>false},
    agents:{assertAvailable:()=>{},canSee:()=>({visible:true,position:[0,0,0]})}};
  world.npcs=new WorldNpcSystem(world);configure(world,count,mode,true);
  return measure(world,count,()=>world.npcs.update(),{scope:'scheduler only; synthetic observations, no physics or rendering',ticks,mode,round});
}
if(process.argv.includes('--compare-tiers')){
  // Same setup, same hard budget, alternating run order to reduce bias.
  for(let round=1;round<=3;round++)for(const mode of round%2?['uniform','tiered']:['tiered','uniform']){
    console.log(JSON.stringify(await real(64,{mode,ticks:1800,round})));
    console.log(JSON.stringify(isolated(1000,{mode,ticks:3600,round})));
  }
}else{
  for(const count of [10,64])console.log(JSON.stringify(await real(count)));
  for(const count of [100,1000])console.log(JSON.stringify(isolated(count)));
}
