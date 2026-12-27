import {AgentScape} from '../../sdk/engine/src/index.ts';
import {actorId,orderId,createDistrictProject,destinations,districtVersion,upgradeDistrict,residentIds} from './district.js';
import {mountLifeMusicHall} from './domain/music/LifeMusicHall.js';
import {mountMusicHallControls} from './domain/music/MusicHallControls.js';
import {createMusicHallCamera} from './domain/music/MusicHallCamera.js';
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
let scene,busy=false,order,closed=false,economy,music,musicControls,hallCamera,workshop;
let stopMeeting,checkpointId=null,conflicted=false,playerHoldingLamp=false,suspended=false;
let locationId='home',residentBridge=null,residentTimer=null,refreshing=false,bridgeStopping=false;
const ready=()=>scene?.getLifecycleState()==='ready';
const disablePlayerControls=()=>{
  document.querySelectorAll('nav button,.actions button,#save').forEach(button=>button.disabled=true);
  musicControls?.disable();
};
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
    musicControls?.refresh(inMusic);
    hallCamera?.setActive(inMusic);music?.setFocused(inMusic);$('music-detail').disabled=busy;
    $('workshop-tools').hidden=locationId!=='creation_studio';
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
  const inMusic=locationId==='music_hall';
  if(!inMusic)hallCamera?.setActive(false);
  const districtCamera=inMusic?hallCamera?.districtPose:null;
  const bundle=(await scene.save()).value;
  const saveId=crypto.randomUUID();
  localStorage.setItem(storageKey,JSON.stringify({bundle,locationId,districtVersion,saveId,...(districtCamera?{districtCamera}:{})}));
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
  hallCamera=createMusicHallCamera(scene,checkpoint?.locationId==='music_hall'?checkpoint.districtCamera:null,level=>{
    const detail=$('music-detail');
    detail.dataset.effective=level;
    detail.title=level==='high'?'当前为原版精细琴体':level==='loading'?'正在载入原版琴体':'当前为轻量琴体';
    if(detail.value==='auto')detail.options[0].textContent=level==='high'?'自动（精细）':level==='loading'?'自动（载入中）':'自动（轻量）';
  });
  $('music-detail').onchange=event=>hallCamera.setQuality(event.target.value);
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
  musicControls=mountMusicHallControls({music,run,status,canInteract:()=>ready()&&!busy&&!closed&&!suspended});
  for(const [id,label,position] of destinations)document.querySelector('[data-place='+id+']').onclick=()=>run(async()=>{
    if(locationId==='music_hall'&&id!=='music_hall'){
      hallCamera?.setActive(false);music?.setFocused(false);
    }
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
    await document.querySelector('[data-place="music_hall"]').onclick();
  }
}
addEventListener('pageshow',event=>{suspended=false;if(event.persisted)void refresh().catch(console.warn);});
addEventListener('pagehide',event=>{
  suspended=true;
  musicControls?.pageHide(event.persisted);
  const bridge=residentBridge;
  // Keepalive disconnect invalidates the broker grants on reload. No reconnect
  // or credentials are persisted. A frozen tab must not retain admissions.
  residentBridge=null;
  if(!event.persisted){
    closed=true;clearInterval(residentTimer);stopMeeting?.();
    const finish=()=>{hallCamera?.setActive(false);workshop?.dispose();music?.dispose();if(scene?.getLifecycleState()!=='executing')scene?.close();};
    if(bridge)void bridge.stop().catch(()=>{}).finally(finish);
    else finish();
  }else if(bridge)void bridge.stop().catch(()=>{});
});
start().catch(error=>{status('启动失败：'+error.message);console.error(error);})
  .finally(()=>{delete document.body.dataset.arrival;});
