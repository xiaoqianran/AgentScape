import {districtLocations} from '../../modules/world/content/lifeDistrictLayout.js';
import './hosted.css';
const residents=['life_resident_a','life_resident_b'],actors=['life_player',...residents];
const label={life_player:'玩家',life_resident_a:'居民 A',life_resident_b:'居民 B'};
// These are host pre-admission rejections; no intent was persisted. Other
// errors and transport loss may happen after a durable write, so stay locked.
const coffeeRejections=new Set(['LIFE_PLAYER_STALE_SESSION','LIFE_PLAYER_VERSION_CONFLICT','LIFE_PLAYER_CAPACITY',
  'LIFE_CAFE_ALREADY_COMPLETED','LIFE_CAFE_REVIEW_REQUIRED']);
const $=id=>document.getElementById(id);

function endpoint(value){
  const u=new URL(value);
  if(u.origin!==value||u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||u.username||u.password)throw Error('仅接受 127.0.0.1 的 HTTP 宿主地址');
  return u.origin;
}
export function mountHostedLife(){
  $('badge').textContent='宿主模式 · 未连接';
  document.querySelector('main').innerHTML=`<section class="world hosted-world" aria-label="宿主街区位置">
  <div id="host-visual"><div id="host-map" aria-label="街区布局"></div></div>
  <p id="host-freshness" role="status">尚无已验证位置</p><span id="host-view-mode" class="subtle">二维布局</span><p class="subtle host-legend">蓝：玩家 · 紫：居民A · 橙：居民B（标记为已提交位置，不是实时动画）</p></section>
  <aside><a href="./">返回本地独立街区</a><h2>连接持久宿主</h2>
  <p class="subtle">此模式只读取服务端已提交的街区状态。所有步行均由宿主执行，不启动本地物理，不读取本地存档。</p>
  <form id="host-connect"><label>本机地址<input id="host-url" value="http://127.0.0.1:39016" required></label>
  <label>专用令牌<input id="host-token" type="password" required autocomplete="off"></label><button>连接</button></form>
  <button id="host-disconnect" disabled>断开</button><p id="host-status" role="status">未连接</p>
  <div id="host-role"></div><div id="host-poses"></div>
  <section id="host-player" hidden><h2>咖啡订单</h2>
  <div class="summary"><span>订单</span><strong id="host-order-status">—</strong></div>
  <div class="summary"><span>咖啡豆</span><strong id="host-stock">—</strong></div>
  <div class="summary"><span>钱包</span><strong id="host-wallet">—</strong></div>
  <p id="host-coffee-proof" class="subtle"></p><button id="host-coffee" disabled>制作、送达并领取工资</button>
  <h2>玩家步行</h2><div id="host-destinations"></div></section>
  <section id="host-operator" hidden><h2>居民日程管理员</h2><label>居民<select id="host-resident"><option value="life_resident_a">居民 A</option><option value="life_resident_b">居民 B</option></select></label>
  <label>活动<select id="host-activity"><option value="shift">工作室值班</option><option value="break">回住宅休息地点</option><option value="meeting">共同会面</option></select></label>
  <button id="host-schedule">安排当前到期任务</button></section>
  <p id="host-intent"></p><h2>我的任务回执</h2><ul id="host-receipts"></ul><h2>日程</h2><ul id="host-events"></ul></aside>`;
  const map=$('host-map');
  for(const room of districtLocations){
    const el=document.createElement('div');el.className='host-room';el.style.left=((room.x+19)/38*100)+'%';el.style.background='#'+room.tint.toString(16);el.textContent=room.label;map.append(el);
    const button=document.createElement('button');button.textContent=room.label;button.dataset.place=room.id;button.disabled=true;
    button.onclick=()=>void write('walk',room.id);$('host-destinations').append(button);
  }
  for(const id of actors){
    const marker=document.createElement('div');marker.className='host-marker';marker.dataset.actor=id;marker.textContent=label[id];marker.hidden=true;map.append(marker);
  }
  let connection=null,snapshot=null,stale=true,busy=false,reading=false,timer,projection=null,coffeeIntent=null;
  function disposeProjection(){
    const old=projection;projection=null;map.hidden=false;$('host-view-mode').textContent='二维布局（无本地物理）';
    if(old){old.container.remove();if(old.view)void old.view.dispose()?.catch(()=>{});}
  }
  function mountProjection(c){
    const container=document.createElement('div');container.className='host-render';container.setAttribute('aria-label','宿主街区三维位置标记');
    $('host-visual').append(container);
    const candidate={container,view:null};projection=candidate;
    void import('./domain/residents/HostedDistrictView.js').then(({mountHostedDistrictView})=>mountHostedDistrictView(container)).then(view=>{
      if(connection!==c||projection!==candidate){void view.dispose()?.catch(()=>{});return;}
      candidate.view=view;$('host-view-mode').textContent='三维位置投影（无本地物理）';
      const canvas=container.querySelector('canvas');
      canvas?.addEventListener('webglcontextlost',()=>{if(projection===candidate)disposeProjection();},{once:true});
      view.update(snapshot?.positions??{});container.classList.add('ready');map.hidden=true;
    }).catch(()=>{if(projection===candidate)disposeProjection();});
  }
  const controls=()=>{
    const enabled=Boolean(connection&&snapshot&&!stale&&!busy&&!snapshot.fault);
    $('host-disconnect').disabled=!connection;
    $('host-connect').querySelector('button').disabled=Boolean(connection);
    $('host-player').hidden=snapshot?.role!=='player';
    $('host-operator').hidden=snapshot?.role!=='operator';
    const economy=snapshot?.economy;
    const unknownCoffee=snapshot?.playerRequests?.some(r=>r.activity==='coffee'&&r.status!=='verified');
    const waitingCoffee=coffeeIntent?.url===connection?.url&&coffeeIntent?.resolved===false;
    $('host-coffee').disabled=!enabled||snapshot?.role!=='player'||!economy||economy.orderStatus!=='pending'||unknownCoffee||waitingCoffee||snapshot.playerRequests?.length>=256;
    $('host-schedule').disabled=!enabled;
    for(const el of $('host-destinations').children)el.disabled=!enabled;
  };
  function show(v){
    const changed=snapshot&&snapshot.epoch!==v.epoch;
    snapshot=v;stale=false;
    $('badge').textContent='宿主模式 · 已连接';
    $('host-freshness').textContent='已提交快照 · 游戏分钟 '+v.gameMinute+' · 状态序号 '+v.sequence;
    $('host-role').textContent='身份：'+(v.role==='player'?'玩家':v.role==='operator'?'居民日程管理员':label[v.role]+'（只读）');
    $('host-status').textContent=v.fault?'宿主需重启；禁止写入':changed?'宿主已重启，已读取新会话；不会重发历史请求':'已读取宿主';
    $('host-poses').replaceChildren(...Object.entries(v.positions).map(([id,pos])=>{
      const p=document.createElement('p');p.dataset.pose=id;p.dataset.position=JSON.stringify(pos);p.textContent=label[id]+' '+pos.map(n=>n.toFixed(2)).join(', ');return p;
    }));
    for(const marker of map.querySelectorAll('[data-actor]')){
      const pos=v.positions[marker.dataset.actor];marker.hidden=!pos;
      if(pos){marker.style.left=((pos[0]+19)/38*100)+'%';marker.style.top=((pos[2]+7.5)/15*100)+'%';}
    }
    const list=(id,rows,format)=>$(id).replaceChildren(...rows.map(row=>{
      const item=document.createElement('li');item.dataset.requestId=row.id;item.textContent=format(row);return item;
    }));
    list('host-receipts',v.playerRequests??v.receipts??[],r=>r.id+' · '+r.status+(r.place?' · '+r.place:'')+
      (r.activity==='coffee'?' · 咖啡订单'+(r.wage?' · 工资 +'+r.wage.amount:''):''));
    const e=v.role==='player'?v.economy:null;
    $('host-order-status').dataset.state=e?.orderStatus??'';
    $('host-order-status').textContent=e?.orderStatus==='completed'?'已送达':e?.orderStatus==='pending'?'待制作':e?.orderStatus??'—';
    $('host-stock').textContent=e?.stock??'—';$('host-wallet').textContent=e?.balance??'—';
    $('host-coffee-proof').textContent=e?.supported?'已提交实体咖啡杯，客桌物理支撑已验证。':e?'尚无已验证送达回执。':'';
    if(v.role==='player'&&coffeeIntent?.url===connection?.url){
      const receipt=v.playerRequests?.find(r=>r.id===coffeeIntent.id);
      coffeeIntent.resolved=receipt?.status==='verified';
      $('host-intent').textContent='请求 '+coffeeIntent.id+' · '+(receipt?.status??'未确认；宿主尚无该请求回执')+' · 不自动重发';
    }
    list('host-events',v.events??[],r=>r.label+' · '+r.status);
    if(projection?.view){
      try{projection.view.update(v.positions);}catch{disposeProjection();}
    }
    controls();
  }
  async function request(c,path,body){
    const response=await fetch(c.url+'/life/'+path,{method:body?'POST':'GET',mode:'cors',cache:'no-store',credentials:'omit',
      redirect:'error',headers:{Authorization:'Bearer '+c.token,...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined,signal:AbortSignal.any([c.controller.signal,AbortSignal.timeout(body?45000:3500)])});
    const data=await response.json();
    if(!response.ok)throw Object.assign(Error(data.error||'LIFE_HTTP_FAILURE'),{status:response.status,code:data.error});
    return data;
  }
  function failed(message){
    stale=true;$('badge').textContent='宿主模式 · 状态过期';$('host-freshness').textContent='状态过期；显示最后一次提交，不是实时位置';
    $('host-status').textContent=message;controls();
  }
  async function refresh(){
    const c=connection;if(!c||reading||busy)return;reading=true;
    try{
      const v=await request(c,'state');
      if(connection!==c)return;
      if(snapshot?.epoch===v.epoch&&(v.sequence<snapshot.sequence||v.gameMinute<snapshot.gameMinute))return;
      show(v);
    }catch(e){if(connection===c)failed('连接失败：'+e.message);}
    finally{reading=false;}
  }
  function disconnect(){
    connection?.controller.abort();disposeProjection();connection=null;snapshot=null;stale=true;busy=false;
    $('badge').textContent='宿主模式 · 未连接';$('host-status').textContent='已断开，本地模式未启动';
    $('host-freshness').textContent='尚无已验证位置';
    for(const m of map.querySelectorAll('[data-actor]'))m.hidden=true;
    for(const id of ['host-poses','host-events','host-receipts','host-role','host-intent'])$(id).replaceChildren();
    $('host-order-status').dataset.state='';
    for(const id of ['host-order-status','host-stock','host-wallet'])$(id).textContent='—';
    $('host-coffee-proof').textContent='';controls();
  }
  $('host-connect').onsubmit=e=>{
    e.preventDefault();if(connection)return;
    try{
      connection={url:endpoint($('host-url').value.trim()),token:$('host-token').value.trim(),controller:new AbortController()};
      $('host-token').value='';mountProjection(connection);controls();void refresh();
    }catch(e){failed(e.message);}
  };
  $('host-disconnect').onclick=disconnect;
  async function write(operation,place){
    const c=connection,v=snapshot;if(!c||!v||busy||stale||v.fault)return;
    const id=crypto.randomUUID();
    const body=operation==='walk'?{id,epoch:v.epoch,expectedVersion:v.playerVersion,place}
      :operation==='coffee'?{id,epoch:v.epoch,expectedVersion:v.playerVersion}
      :{id,epoch:v.epoch,expectedRevision:v.revision,residentId:$('host-resident').value,activity:$('host-activity').value,dueMinute:v.gameMinute};
    if(operation==='coffee')coffeeIntent={url:c.url,id,resolved:false};
    else if(coffeeIntent?.resolved)coffeeIntent=null;
    busy=true;controls();$('host-intent').textContent='请求 '+id+' · 正在等待，不会自动重发';
    try{
      const result=await request(c,operation,body);
      if(connection===c)$('host-intent').textContent='请求 '+id+' · '+result.status;
    }catch(e){
      if(connection===c){
        if(operation==='coffee'&&e.status===400&&coffeeRejections.has(e.code)){
          coffeeIntent=null;$('host-intent').textContent='请求 '+id+' · 宿主未接纳（'+e.code+'），刷新后可核对状态，不自动重发';
        }else $('host-intent').textContent='请求 '+id+' · 未确认，请核对宿主回执，不自动重试';
        failed(e.message);
      }
    }finally{
      if(connection===c){busy=false;controls();void refresh();}
    }
  }
  $('host-coffee').onclick=()=>void write('coffee');
  $('host-schedule').onclick=()=>void write('schedule');
  timer=setInterval(()=>void refresh(),1000);controls();
  addEventListener('pagehide',()=>{clearInterval(timer);timer=null;disconnect();});
  addEventListener('pageshow',()=>{if(timer===null)timer=setInterval(()=>void refresh(),1000);});
}
