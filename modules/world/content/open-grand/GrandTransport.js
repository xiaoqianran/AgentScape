// Playback, score cursor and mesh animation share a single AudioContext clock.
const worklet=new URL('./LuneProcessor.js',import.meta.url);
const solver=new URL('./lune.wasm',import.meta.url);
const model=new URL('./lune.bin',import.meta.url);
const modules=new WeakMap();
let resources;
async function bytes(url){const response=await fetch(url);if(!response.ok)throw Error('无法加载 Open Grand：'+response.status);return response.arrayBuffer();}
async function createVoice(context,destination) {
  if(!context?.audioWorklet)throw Error('Open Grand 需要在 localhost 或 HTTPS 下使用 AudioWorklet');
  if(!modules.has(context))modules.set(context,context.audioWorklet.addModule(worklet).catch(e=>{modules.delete(context);throw e;}));
  resources??=Promise.all([bytes(solver).then(b=>WebAssembly.compile(b)),bytes(model)]).catch(e=>{resources=null;throw e;});
  const [[module,parameters]]=await Promise.all([resources,modules.get(context)]);
  const node=new AudioWorkletNode(context,'agentscape-lune-physical',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{module,parameters}});
  const gain=context.createGain();node.connect(gain);gain.connect(destination);
  let peak=0;
  try{await new Promise((yes,no)=>{
    const timer=setTimeout(()=>no(Error('Open Grand 初始化超时')),12000);
    node.onprocessorerror=()=>{clearTimeout(timer);no(Error('Open Grand 音频线程异常'));};
    node.port.onmessage=({data})=>{if(data.kind==='ready'){clearTimeout(timer);yes();}if(data.kind==='signal')peak=data.peak;};
  });}catch(e){node.disconnect();gain.disconnect();node.port.close();throw e;}
  return {start(events,origin){peak=0;node.port.postMessage({kind:'play',events,origin});},
    strike(midi,velocity,startAt,duration){node.port.postMessage({kind:'strike',midi,velocity,startAt,duration});return ()=>node.port.postMessage({kind:'release',midi});},
    stop(){node.port.postMessage({kind:'stop'});},volume(v){gain.gain.setTargetAtTime(v,context.currentTime,.01);},
    peak:()=>peak,dispose(){node.port.postMessage({kind:'dispose'});node.disconnect();gain.disconnect();node.port.close();}};
}
export function scoreEvents(score){
  if(!score?.notes?.length||score.notes.length>100000||!Number.isFinite(score.duration)||score.duration<=0||score.duration>14400)throw Error('乐谱为空、超过 4 小时或含无效时长');
  const e=[];
  for(const n of score.notes){
    if(!Number.isInteger(n.midi)||n.midi<21||n.midi>108||!Number.isFinite(n.velocity)||n.velocity<1||n.velocity>127||
       !Number.isFinite(n.time)||n.time<0||!Number.isFinite(n.duration)||n.duration<=0||n.time+n.duration>score.duration+.001)throw Error('乐谱含无效琴键或时间');
    e.push([n.time,1,n.midi,n.velocity],[n.time+n.duration,2,n.midi,0]);
  }
  const pedals=score.continuousPedals??score.pedals??[];
  if(pedals.length>100000)throw Error('踏板事件过多');
  for(const p of pedals){
    const cc=p.cc??64,v=Number(p.down);
    if(![64,66,67].includes(cc)||!Number.isFinite(p.time)||p.time<0||p.time>score.duration+.001||!Number.isFinite(v)||v<0||v>1)throw Error('无效踏板事件');
    e.push([p.time,3,cc,v]);
  }
  // A repeated attack at the end of a previous note must survive its release.
  e.sort((a,b)=>a[0]-b[0]||((a[1]===1)-(b[1]===1)));
  // Some sequencers omit the final pedal-up. Preserve natural string decay;
  // lift only pedals still depressed, never reset or mute the render bus here.
  const lastPedals=new Map();
  for(const [,type,key,value] of e)if(type===3)lastPedals.set(key,value);
  for(const [cc,value] of lastPedals)if(value>0)e.push([Math.max(score.duration,e.at(-1)[0]),3,cc,0]);
  const counts=new Uint32Array(128);
  return e.filter(([,type,k])=>{
    if(type===1){counts[k]++;return true;}
    if(type===2)return --counts[k]===0;
    return true;
  });
}
const empty=()=>({keys:new Map(),pedals:new Map(),held:new Map(),caught:new Map()});
function apply(state,[,type,key,value]){
  if(type===1){state.keys.set(key,value);state.held.delete(key);}
  else if(type===2){if(state.keys.has(key)&&(state.pedals.get(64)>=.5||state.caught.has(key)))state.held.set(key,state.keys.get(key));state.keys.delete(key);}
  else {if(key===66){if(value>=.5&&!(state.pedals.get(66)>=.5))state.caught=new Map(state.keys);if(value<.5)state.caught.clear();}
    state.pedals.set(key,value);if(!(state.pedals.get(64)>=.5))for(const n of state.held.keys())if(!state.caught.has(n))state.held.delete(n);}
}
function stateAt(events,pos){const state=empty();let i=0;while(i<events.length&&events[i][0]<pos)apply(state,events[i++]);return {state,i};}
export function scheduleFrom(events,from,speed){
  const {state:s,i}=stateAt(events,from),out=[];
  // Rearticulate held/sustained notes when seeking, not an exact waveform snapshot.
  for(const [k,v] of s.caught)out.push([0,1,k,v]);
  for(const [k,v] of s.pedals)out.push([0,3,k,v]);
  for(const [k,v] of [...s.held,...s.keys])if(!s.caught.has(k))out.push([0,1,k,v]);
  for(const k of s.held.keys())out.push([0,2,k,0]);
  for(let j=i;j<events.length;j++){const [t,...event]=events[j];out.push([(t-from)/speed,...event]);}
  return out;
}
export async function createGrandTransport(context,destination,draw=()=>{}){
  const voice=await createVoice(context,destination);
  let score=null,events=[],state=empty(),cursor=0,base=0,origin=0,speed=1,playing=false,closed=false;
  let volume=.72;voice.volume(volume);
  const pos=()=>Math.min(score?.duration??0,base+(playing?Math.max(0,context.currentTime-origin)*speed:0));
  const read=()=>({time:pos(),duration:score?.duration??0,playing,speed,volume,peak:voice.peak()});
  function update(force=false){if(!score||closed||(!playing&&!force))return;const t=pos();
    while(cursor<events.length&&events[cursor][0]<=t)apply(state,events[cursor++]);
    if(playing&&t>=score.duration){playing=false;base=score.duration;state=empty();}
    draw(playing?state.keys:new Map(),playing?state.pedals:new Map(),read());
  }
  function park(t,ring){base=t;playing=false;({state,i:cursor}=stateAt(events,t));
    if(ring){origin=context.currentTime+.04;voice.start(scheduleFrom(events,t,speed),origin);playing=true;}else voice.stop();
    update(true);
  }
  function play(){if(closed||!score)throw Error('请先导入乐谱');if(context.state!=='running')throw Error('请先启用声音');if(!playing)park(base>=score.duration?0:base,true);}
  return {strike(midi,velocity,startAt,duration){if(playing)throw Error('自动演奏中');return voice.strike(midi,velocity,startAt,duration);},load(s){const next=scoreEvents(s);score=s;events=next;park(0,false);},play,
    pause(){park(pos(),false);},seek(t){if(!Number.isFinite(t)||!score)throw Error('无效播放位置');park(Math.min(score.duration,Math.max(0,t)),playing&&t<score.duration);},
    rate(v){if(!Number.isFinite(v)||v<.25||v>2)throw Error('播放速度必须为 0.25–2');const t=pos();speed=v;park(t,playing);},
    volume(v){if(!Number.isFinite(v)||v<0||v>1)throw Error('音量无效');volume=v;voice.volume(v);},update,read,
    dispose(){if(closed)return;park(0,false);closed=true;voice.dispose();}};
}
