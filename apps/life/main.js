import {AgentScape} from '../../sdk/engine/src/index.ts';
import {actorId,orderId,createDistrictProject,destinations,districtVersion,upgradeDistrict,residentIds} from './district.js';
import {mountLifeMusicHall} from './domain/music/LifeMusicHall.js';
import {mountLifeWorkshopDisplay} from './domain/workshop/WorkshopDisplay.js';
import {LocalActorBridge,isLocalLife} from './LocalActorBridge.js';
import {studioMeeting,studioMeetingCodec} from './domain/residents/StudioMeeting.js';
import {mountMeeting} from './domain/residents/MeetingControls.js';
import {initializeLifeCafe} from './domain/economy/LifeCafe.js';
import './style.css';
// This branch also runs before the independent economy package is merged.
const economyModule=Object.values(import.meta.glob('./domain/economy/LifeEconomy.js',{eager:true}))[0];

const $=id=>document.getElementById(id);
const storageKey='agentscape.life.district.v1';
let scene,busy=false,order,closed=false,economy,music,workshop;
let stopMeeting,checkpointId=null,conflicted=false,playerHoldingLamp=false,suspended=false;
let locationId='home',residentBridge=null,residentTimer=null,refreshing=false,bridgeStopping=false;
const ready=()=>scene?.getLifecycleState()==='ready';
const disablePlayerControls=()=>document.querySelectorAll('nav button,.actions button,#save,#music-audio,[id^="music-"]:is(input,button,select),[data-midi]').forEach(button=>button.disabled=true);
const status=message=>{$('status').textContent=message};
const orderLabels={pending:'待制作',claimed:'已接受',reserved:'原料已保留',producing:'制作中',ready:'待取杯',carrying:'待送达',completed:'已送达'};
const placeNames=Object.fromEntries(destinations.map(([id,label])=>[id,label]));
const makeStages=['pending','claimed','reserved','producing'];
const taskButtons=['deliver','carry','make','wage','place','buy'];
function renderNextStep({phase,lamp,earned,canBuy,installed,heldLamp}){
  const carrying=phase==='carrying',making=makeStages.includes(phase),pickingUp=phase==='ready';
  const available={
    make:locationId==='cafe'&&making,carry:locationId==='cafe'&&pickingUp,deliver:carrying,
    wage:Boolean(economy)&&phase==='completed'&&!earned,
    buy:!carrying&&locationId==='shop'&&canBuy,
    place:!carrying&&lamp?.ownerId===actorId&&!installed
  };
  const primary=taskButtons.find(id=>available[id]);
  const walk=primary?null:making||pickingUp?'cafe':canBuy?'shop':null;
  const hint=({
    make:'在制作台为客人准备咖啡。',
    carry:'咖啡已在制作台，先拿起杯子。',
    deliver:'手中拿着咖啡，送到客桌后即可保存。',
    wage:'订单已送达，可以领取工资。',
    buy:'余额足够，可以在商店购买台灯。',
    place:'台灯已购买，搬回住宅并放到桌面。'
  })[primary]??(walk==='cafe'
    ?(pickingUp?'回咖啡店取制作台上的咖啡。':'到咖啡店后才能开始制饮。')
    :walk==='shop'?'到商店后即可购买台灯。'
    :installed?'台灯已经放在住宅桌面，可以自由探索街区。'
    :lamp?.ownerId&&lamp.ownerId!==actorId?'台灯已被购买，可以自由探索街区。'
    :lamp?'余额不足，暂不能购买台灯。':'当前没有待办事项，可以步行前往其他地点。');
  $('current-location').textContent='当前位置 · '+(placeNames[locationId]??'街区');
  $('next-hint').textContent=hint;
  for(const id of taskButtons){
    const button=$(id);
    button.hidden=!available[id];
    button.disabled=busy||button.hidden;
    button.classList.toggle('primary',id===primary);
  }
  const go=$('next-walk');
  go.hidden=!walk;go.disabled=busy||!walk;go.classList.toggle('primary',Boolean(walk));
  if(walk)go.textContent='前往'+placeNames[walk];
  go.onclick=walk?()=>document.querySelector('[data-place='+walk+']').click():null;
  const saveHint=carrying?'送达咖啡后即可保存。':heldLamp?'先将手中的台灯放下再保存。':'';
  $('save').disabled=busy||Boolean(saveHint);
  $('save-hint').hidden=!saveHint;
  $('save-hint').textContent=saveHint;
}
const commerce=async(request)=>(await scene.commerce(request,{requestId:crypto.randomUUID()})).value;
const act=(operation,fields={})=>commerce({operation,actorId,orderId,...fields});
async function interact(input){
  const job=await scene.waitJob(scene.interact({actor:actorId,...input}).id);
  if(job.result?.verification?.status!=='verified'){
    console.warn('Life interaction rejected',job.result||job);
    throw Error('物理交互未完成 '+(job.result?.diagnostics?.[0]?.code||job.result?.verification?.status||job.status));
  }
}
async function refresh() {
  if(closed||!ready()){disablePlayerControls();return;}
  refreshing=true;
  try {
    const state=await commerce({operation:'status'});
    order=state.orders?.find(x=>x.orderId===orderId);
    $('order').textContent=orderLabels[order?.status]||'尚无订单';
    $('stock').textContent=state.inventory?.[0]?.available??'—';
    for(const button of document.querySelectorAll('[data-place]')){
      button.disabled=busy;
      button.setAttribute('aria-current',button.dataset.place===locationId?'location':'false');
    }
    const inMusic=locationId==='music_hall';
    $('music-tools').hidden=!inMusic;
    $('workshop-tools').hidden=locationId!=='creation_studio';
    const musicState=music?.read();
    $('music-source').textContent=musicState?.audioLabel||'未启用';
    $('music-audio').disabled=busy||!inMusic||!music||musicState.audioMode!=='unavailable';
    $('music-ace').disabled=$('music-file').disabled=busy||!inMusic||!music||musicState.audioMode==='unavailable';
    const perf=musicState?.performance;
    for(const id of ['music-play','music-pause','music-speed','music-seek','music-volume','music-export'])
      $(id).disabled=busy||!inMusic||!musicState?.scoreRevision||(id==='music-play'&&perf?.playing)||(id==='music-pause'&&!perf?.playing);
    for(const button of document.querySelectorAll('[data-midi]'))button.disabled=busy||!inMusic||!music||musicState.audioMode==='unavailable';
    playerHoldingLamp=scene.observe({limit:50}).objects.find(x=>x.id==='shop_lamp')?.state?.heldBy===actorId;
    const economyView=economy?.status();
    const lamp=economyView?.stock.find(x=>x.sku==='desk-lamp');
    const earned=economyView?.receipts.some(x=>x.kind==='wage'&&x.orderId===orderId);
    const canBuy=Boolean(lamp&&lamp.ownerId==null&&economyView.balance>=lamp.price);
    if(economyView)$('wallet').textContent=String(economyView.balance);
    const installed=economy&&scene.verify([{id:'installed-lamp',kind:'relation-exists',subject:'shop_lamp',predicate:'ON',object:'home_desk'}]).verification.status==='verified';
    renderNextStep({phase:order?.status,lamp,earned,canBuy,installed,heldLamp:playerHoldingLamp});
  }finally{refreshing=false;}
}
async function run(fn) {
  if(busy||!scene||closed)return;
  if(!ready()){status('居民正在执行动作，完成后再操作。');return;}
  busy=true;
  try { await refresh(); await fn(); }
  catch(error){status('未完成：'+(error.code||error.message)); console.warn(error);}
  finally {busy=false; await refresh();}
}
// A stale same-origin tab may explore, but cannot replace another writer's save.
async function exclusive(fn){
  const guarded=async()=>{
    const raw=localStorage.getItem(storageKey);
    const version=raw===null?null:(JSON.parse(raw).saveId??'legacy');
    if(version!==checkpointId){conflicted=true;throw Error('其他页面已保存，请刷新此页。');}
    return fn();
  };
  return navigator.locks?navigator.locks.request(storageKey,guarded):guarded();
}
const save=()=>exclusive(writeSave);
async function writeSave() {
  const bundle=(await scene.save()).value;
  const saveId=crypto.randomUUID();
  localStorage.setItem(storageKey,JSON.stringify({bundle,locationId,districtVersion,saveId}));
  checkpointId=saveId;
}
// The position panel normally polls, but a verified arrival must publish
// its physical readback before announcing success to the user.
function renderResidentPoses(){
  if($('resident-tools').hidden||['closed','quarantined'].includes(scene.getLifecycleState()))return;
  for(const a of scene.actors().agents.filter(a=>[actorId,...residentIds].includes(a.id))){
    const el=$('pose-'+a.id);
    el.dataset.position=JSON.stringify(a.position);
    el.textContent=a.position?.map(n=>n.toFixed(2)).join(', ')||'未注册';
  }
}
function mountResidents(){
  if(!isLocalLife())return;
  $('resident-tools').hidden=false;
  const render=()=>{
    const connected=residentBridge?.snapshot().status==='connected';
    $('badge').textContent=connected?'居民已连接':'本地街区';
    $('resident-state').textContent=connected?'已连接（仅观察与步行）':residentBridge?.snapshot().status==='connecting'?'正在配对…':'未连接';
    $('resident-connect').disabled=Boolean(residentBridge);
    $('resident-disconnect').disabled=!residentBridge||bridgeStopping;
    renderResidentPoses();
  };
  let wasReady=ready();
  residentTimer=setInterval(()=>{
    if(closed)return;
    if(residentBridge||$('resident-tools').open)render();
    const available=ready();
    if(!busy&&!refreshing&&available!==wasReady){
      if(!available)disablePlayerControls();
      else void refresh().catch(error=>console.warn(error));
    }
    wasReady=available;
  },250);
  $('resident-tools').ontoggle=()=>{if(!closed)render();};
  render();
  $('resident-connect').onclick=async()=>{
    if(residentBridge||closed||busy||!ready())return;
    const code=$('resident-code').value.trim();$('resident-code').value='';
    let bridge;
    try {
      bridge=new LocalActorBridge(scene,{serverUrl:$('resident-endpoint').value,canAdmit:()=>!busy&&!closed&&!refreshing});
      residentBridge=bridge;render();
      await bridge.connect(code);
      if(residentBridge===bridge)render();
    }catch(error){
      bridge?.dispose();
      if(residentBridge===bridge)residentBridge=null;
      render();status('配对失败：'+(error.code||error.message));
    }
  };
  $('resident-disconnect').onclick=async()=>{
    const bridge=residentBridge;if(!bridge||bridgeStopping)return;
    bridgeStopping=true;render();
    try{await bridge.stop();}
    catch(error){status('断开失败：'+(error.code||error.message));}
    finally{if(residentBridge===bridge)residentBridge=null;bridgeStopping=false;render();await refresh();}
  };
}

async function start() {
  const raw=localStorage.getItem(storageKey);
  const checkpoint=raw?JSON.parse(raw):null;
  checkpointId=checkpoint?(checkpoint.saveId??'legacy'):null;
  if(checkpoint&&(checkpoint.districtVersion??1)>districtVersion)throw Error('存档来自较新的街区版本。');
  scene=await AgentScape.open({canvas:'#viewport',rendererMode:'webgl2',autoStart:true,
    extensionCodecs:[studioMeetingCodec,...(economyModule?[economyModule.lifeEconomyCodec]:[])],
    ...(checkpoint?{bundle:checkpoint.bundle}:{project:createDistrictProject()})});
  if(globalThis.lifeCloudShift===true)(await import('./domain/residents/CloudSeat.js')).installCloudSeat(scene,residentIds[0],status);
  if(checkpoint){
    locationId=checkpoint.locationId;
    if((checkpoint.districtVersion??1)<districtVersion){
      await upgradeDistrict(scene);
      await save();
    }
  }
  else await initializeLifeCafe(scene);
  if(economyModule){
    economy=await economyModule.createLifeEconomy(scene,{actorId});
  }
  music=await mountLifeMusicHall(scene,{actorId});
  if(typeof window.lifeWorkshopFrame==='function'){
    workshop=await mountLifeWorkshopDisplay({scene,onStatus:state=>{
      const el=$('workshop-status');el.dataset.workshopState=state;
      el.textContent=state==='published'?'已授权展出':'暂无授权作品';
    }});
  }
  $('music-audio').onclick=()=>run(async()=>{
    const state=await music.enableAudio();status('声音已启用：'+state.audioLabel);
  });
  let notation,loadedScore,showRevision=0;
  const stamp=v=>Math.floor(v/60)+':'+String(Math.floor(v)%60).padStart(2,'0');
  const display=s=>{
    notation?.update(s.time);
    if(!busy&&!closed&&locationId==='music_hall'){
      $('music-play').disabled=s.playing;$('music-pause').disabled=!s.playing;
    }
    if(document.activeElement!==$('music-seek'))$('music-seek').value=String(s.time);
    $('music-time').textContent=stamp(s.time)+' / '+stamp(s.duration);
    $('music-time').dataset.playing=String(s.playing);
    $('music-time').dataset.signal=s.peak>0?'detected':'pending';
  };
  const importPianoFile=async file=>{
    try{
      const {loadPianoScore}=await import('./domain/music/ScoreImport.js');
      const {mountPianoScore}=await import('./domain/music/ScoreView.js');
      const score=await loadPianoScore(file);
      const next=document.createElement('div');next.className='score-page';
      $('music-score').append(next);
      let view;
      try {view=await mountPianoScore(next,score,t=>display(music.control('seek',t)));music.loadScore(score,display);}
      catch(e){view?.dispose();next.remove();throw e;}
      notation?.dispose();$('music-score').replaceChildren(next);notation=view;loadedScore=score;
      showRevision++;$('music-score').dataset.revision=String(showRevision);
      $('music-seek').max=String(score.duration);
      display(music.read().performance);
      $('music-file-state').textContent=(score.title||file.name)+' · '+score.notes.length+' 个音符';
      status('乐谱已就绪；播放时自动走近钢琴。');
    }catch(error){$('music-file-state').textContent='未导入：'+error.message;throw error;}
  };
  $('music-file').onchange=event=>run(async()=>{
    const file=event.target.files[0];
    try{if(file)await importPianoFile(file);}
    finally{event.target.value='';}
  });
  $('music-ace').onclick=()=>run(async()=>{
    const response=await fetch('/ace-piano/latest.json',{cache:'no-store'});
    if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))
      throw new Error('尚无 009 作品，请先导出至本机音乐厅');
    const {title,midi}=await response.json();
    if(typeof midi!=='string'||midi.length>2800000)throw new Error('009 乐谱数据无效');
    const bytes=Uint8Array.from(atob(midi),c=>c.charCodeAt(0));
    await importPianoFile(new File([bytes],title+'.mid',{type:'audio/midi'}));
  });
  $('music-export').onclick=()=>run(async()=>{
    if(!loadedScore)return;
    const {exportPianoMidi}=await import('./domain/music/ScoreExport.js');
    const url=URL.createObjectURL(new Blob([exportPianoMidi(loadedScore)],{type:'audio/midi'}));
    const anchor=document.createElement('a');anchor.href=url;anchor.download='agentscape-piano.mid';
    anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  $('music-play').onclick=()=>run(async()=>{await music.playScore();status('自动演奏已开始');});
  $('music-pause').onclick=()=>run(()=>display(music.control('pause')));
  for(const [id,op] of [['music-seek','seek'],['music-speed','rate'],['music-volume','volume']])
    $(id).onchange=()=>run(()=>display(music.control(op,Number($(id).value))));
  window.addEventListener('pagehide',event=>{
    if(!event.persisted)notation?.dispose();
    else if(music?.read().performance?.playing)music.control('pause');
  });
  for(const key of document.querySelectorAll('[data-midi]'))key.onclick=()=>run(async()=>{
    const job=await music.pressKey(Number(key.dataset.midi),.7);
    if(job.result?.verification?.status!=='verified')throw Error('琴键尚未验证');
    const note=music.read().lastPress;
    if(!note)throw Error('缺少琴键回执');
    status('琴键已演奏：'+key.textContent+'，'+(note.timbre==='sample-pack'?'实录音色':'Open Grand'));
  });
  for(const [id,label,position] of destinations)document.querySelector('[data-place='+id+']').onclick=()=>run(async()=>{
    status('正在步行前往'+label+'…');
    await interact({action:'navigate',position});
    locationId=id;renderResidentPoses();status('已到达'+label);
  });
  $('make').onclick=()=>run(async()=>{
    await interact({action:'navigate',position:[-1.6,0,-.65]});
    if(order.status==='pending') await act('claim');
    if(['pending','claimed'].includes(order.status)) await act('reserve');
    if(order.status!=='producing')await act('start');
    await act('collect'); status('咖啡已制作，杯子在制作台。');
  });
  $('carry').onclick=()=>run(async()=>{
    await interact({action:'pickup',target:order.objectId});
    await act('pickup',{objectId:order.objectId});status('已拿起新制咖啡。');
  });
  $('deliver').onclick=()=>run(async()=>{
    await interact({action:'place',target:'cafe_guest_table',surfaceId:'top'});
    await act('deliver',{objectId:order.objectId});await save();status('客桌已收到咖啡，订单履约完成。');
  });
  $('wage').onclick=()=>run(async()=>{
    await economy.claimWage({orderId});await save();status('工资已入账并保存。');
  });
  $('buy').onclick=()=>run(async()=>{
    await interact({action:'navigate',position:[7,0,-.45]});
    await economy.buy({sku:'desk-lamp',requestId:crypto.randomUUID()});
    await save();status('台灯已购买并保存，可以搬回家。');
  });
  $('place').onclick=()=>run(async()=>{
    const lamp=scene.observe({limit:50}).objects.find(x=>x.id==='shop_lamp');
    if(lamp?.state?.heldBy!==actorId)await interact({action:'pickup',target:'shop_lamp'});
    await interact({action:'place',target:'home_desk',surfaceId:'top'});
    if(scene.verify([{id:'installed-lamp',kind:'relation-exists',subject:'shop_lamp',predicate:'ON',object:'home_desk'}]).verification.status!=='verified')throw Error('台灯尚未在住宅桌面落稳。');
    locationId='home';await save();status('台灯已放在住宅桌面并保存。');
  });
  $('save').onclick=()=>run(async()=>{await save();status('已保存当前世界。');});
  stopMeeting=mountMeeting({meeting:studioMeeting(scene),exclusive,writeSave,run,
    available:()=>!closed&&!suspended&&!document.hidden&&!residentBridge&&!bridgeStopping&&!conflicted,
    idle:()=>!busy&&!refreshing&&ready()&&!playerHoldingLamp&&order?.status!=='carrying',
    conflicted:()=>conflicted});
  mountResidents();
  status(checkpoint?'已恢复街区存档。':'欢迎来到晨光街区，选择咖啡店开始。');
  await refresh();
  if(window.location.hash==='#music-hall' && locationId!=='music_hall'){
    document.querySelector('[data-place="music_hall"]').click();
  }
}
addEventListener('pageshow',()=>{suspended=false;});
addEventListener('pagehide',event=>{
  suspended=true;
  const bridge=residentBridge;
  // Keepalive disconnect invalidates the broker grants on reload. No reconnect
  // or credentials are persisted. A frozen tab must not retain admissions.
  residentBridge=null;
  if(!event.persisted){
    closed=true;clearInterval(residentTimer);stopMeeting?.();
    const finish=()=>{workshop?.dispose();music?.dispose();if(scene?.getLifecycleState()!=='executing')scene?.close();};
    if(bridge)void bridge.stop().catch(()=>{}).finally(finish);
    else finish();
  }else if(bridge)void bridge.stop().catch(()=>{});
});
start().catch(error=>{status('启动失败：'+error.message);console.error(error);});
