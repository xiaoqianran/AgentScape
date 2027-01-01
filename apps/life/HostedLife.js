import {practicePlayer} from './domain/music/PracticePlayer.js';
import {districtLocations} from '../../modules/world/content/lifeDistrictLayout.js';
import './hosted.css';
const residents=['life_resident_a','life_resident_b'],actors=['life_player',...residents];
const label={life_player:'玩家',life_resident_a:'居民 A',life_resident_b:'居民 B'};
// These are host pre-admission rejections; no intent was persisted. Other
// errors and transport loss may happen after a durable write, so stay locked.
const economyActions=new Set(['serve','clear','restock','coffee','buy-lamp','place-lamp']);
const economyRejections=new Set(['LIFE_CAFE_BLOCKED','LIFE_CAFE_NOT_NEEDED','LIFE_PLAYER_STALE_SESSION','LIFE_PLAYER_VERSION_CONFLICT','LIFE_PLAYER_CAPACITY',
  'LIFE_CAFE_ALREADY_COMPLETED','LIFE_CAFE_REVIEW_REQUIRED','LIFE_PLAYER_REQUEST_CONFLICT',
  'LIFE_SHOP_REVIEW_REQUIRED','LIFE_SHOP_NOT_OWNED','LIFE_SHOP_ALREADY_INSTALLED']);
const $=id=>document.getElementById(id);

function endpoint(value){
  let u;
  try{u=new URL(value);}catch{}
  if(!u||u.origin!==value||u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||u.username||u.password)throw Error('仅接受 127.0.0.1 的 HTTP 宿主地址');
  return u.origin;
}
export function mountHostedLife(){
  $('badge').textContent='宿主模式 · 未连接';
  document.querySelector('main').innerHTML=`<section class="world hosted-world" aria-label="宿主街区位置">
  <div id="host-visual"><div id="host-map" aria-label="街区布局"></div></div>
  <p id="host-freshness" role="status">尚无已验证位置</p><span id="host-view-mode" class="subtle">二维布局</span><p class="subtle host-legend">蓝：玩家 · 紫：居民A · 橙：居民B（标记为已提交位置，不是实时动画）</p></section>
  <aside><a href="./">返回本地独立街区</a>
  <form id="host-connect"><h2>连接持久宿主</h2>
  <p class="subtle">所有步行均由宿主执行，不启动本地物理，不读取本地存档。</p>
  <label>本机地址<input id="host-url" value="http://127.0.0.1:39016" required></label>
  <label>专用令牌<input id="host-token" type="password" required autocomplete="off"></label><button>连接</button></form>
  <button id="host-disconnect" disabled hidden>断开</button><p id="host-status" role="status">未连接</p>
  <div id="host-role"></div><p class="subtle" id="host-return" hidden></p>
  <section id="host-player" hidden>
  <section class="next-step" aria-labelledby="host-next-title">
    <small id="host-current-location">当前位置 · 待读取</small><h2 id="host-next-title">今日下一步</h2><p id="host-next-hint" class="next-hint"></p>
    <div class="actions"><button id="host-coffee" disabled hidden>制作、送达并领取工资</button>
    <button id="host-buy-lamp" disabled hidden>购买台灯</button>
    <button id="host-place-lamp" disabled hidden>将台灯放到住宅桌面</button></div>
  </section>
  <h2>街区状态</h2>
  <div class="summary"><span>订单</span><strong id="host-order-status">—</strong></div>
  <div class="summary"><span>咖啡豆</span><strong id="host-stock">—</strong></div>
  <div class="summary"><span>钱包</span><strong id="host-wallet">—</strong></div>
  <p id="host-coffee-proof" class="subtle"></p>
  <div class="summary"><span>商店台灯</span><strong id="host-lamp-status">—</strong></div>
  <p id="host-lamp-proof" class="subtle"></p>
  <h2>咖啡店交接</h2><p id="host-service" role="status"></p>
  <div class="actions"><button id="host-clear" disabled hidden>收回已用杯 · 清桌</button>
  <button id="host-serve" disabled hidden>接下一单并送达</button>
  <button id="host-restock" disabled hidden>从商店补货</button></div>
  <h2>玩家步行</h2><div id="host-destinations"></div></section>
  <div id="host-luna"></div><details id="host-journal" hidden><summary>居民 A · 生活日记与计划</summary><div id="host-days"></div></details><div id="host-poses"></div>
  <section id="host-practice" hidden><h2>居民 A · 钢琴练习</h2><p></p><small></small>
  <label><input type="checkbox">听后续练习</label><button disabled>回放最近练习</button><output></output><details hidden><summary>近 30 次练习 · 误差 ≤ 0.15 mm 达标</summary><ol></ol></details></section>
  <section id="host-industry" hidden>
    <h2>街区工坊</h2>
    <p id="host-batch" role="status"></p><p id="host-needs" hidden></p><p id="host-materials" class="subtle"></p>
    <details><summary>工序、工具与分账</summary><p id="host-tools"></p><p id="host-skills" class="subtle"></p><ol id="host-trades"></ol></details>
    <button id="host-advance" hidden>推进一道经营决策</button>
  </section>
  <section id="host-operator" hidden><h2>居民日程管理员</h2><label>居民<select id="host-resident"><option value="life_resident_a">居民 A</option><option value="life_resident_b">居民 B</option></select></label>
  <label>活动<select id="host-activity"><option value="shift">工作室值班</option><option value="break">回住宅休息地点</option><option value="meeting">共同会面</option></select></label>
  <button id="host-pause" hidden></button><button id="host-schedule">安排当前到期任务</button></section>
  <p id="host-intent"></p><h2>我的任务回执</h2><ul id="host-receipts"></ul><h2>日程</h2><ul id="host-events"></ul></aside>`;
  const practice=practicePlayer($('host-practice'),(notes,t)=>projection?.view?.playKeys(notes,t));
  const map=$('host-map');
  for(const room of districtLocations){
    const el=document.createElement('div');el.className='host-room';el.style.left=((room.x+19)/38*100)+'%';el.style.background='#'+room.tint.toString(16);el.textContent=room.label;map.append(el);
    const button=document.createElement('button');button.textContent=room.label;button.dataset.place=room.id;button.disabled=true;
    button.onclick=()=>void write('walk',room.id);$('host-destinations').append(button);
  }
  for(const id of actors){
    const marker=document.createElement('div');marker.className='host-marker';marker.dataset.actor=id;marker.textContent=label[id];marker.hidden=true;map.append(marker);
  }
  const lampMarker=document.createElement('div');lampMarker.className='host-marker host-lamp';lampMarker.textContent='台灯';lampMarker.hidden=true;map.append(lampMarker);
  let connection=null,snapshot=null,stale=true,busy=false,timer,projection=null,actionIntent=null;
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
      view.update(snapshot?.positions??{},snapshot?.objects??{});container.classList.add('ready');map.hidden=true;
    }).catch(()=>{if(projection===candidate)disposeProjection();});
  }
  const controls=()=>{
    const enabled=Boolean(connection&&snapshot&&!stale&&!busy&&!snapshot.fault);
    $('host-disconnect').disabled=$('host-disconnect').hidden=!connection;
    $('host-connect').hidden=Boolean(connection);
    $('host-player').hidden=snapshot?.role!=='player';
    $('host-operator').hidden=snapshot?.role!=='operator';
    $('host-industry').hidden=!snapshot?.industry;
    $('host-advance').hidden=snapshot?.role!=='operator';
    $('host-advance').disabled=!enabled||snapshot?.autonomy?.paused;
    const economy=snapshot?.economy;
    const unknown=snapshot?.playerRequests?.some(r=>economyActions.has(r.activity)&&r.status!=='verified');
    const waiting=actionIntent?.worldKey===snapshot?.worldKey&&actionIntent?.url===connection?.url&&actionIntent?.resolved===false;
    const canAct=enabled&&snapshot?.role==='player'&&economy&&!unknown&&!waiting;
    const lamp=economy?.lamp;
    const available={
      'host-serve':Boolean(economy?.canServe),
      'host-clear':Boolean(economy?.clearable),
      'host-restock':economy?.reserve>0&&economy.stock<economy.capacity,
      'host-coffee':economy?.orderStatus==='pending',
      'host-buy-lamp':Boolean(lamp&&lamp.ownerId===null&&lamp.onCounter&&economy.balance>=lamp.price),
      'host-place-lamp':Boolean(lamp?.ownerId==='life_player'&&!lamp.installed&&lamp.onCounter)
    };
    // The position label describes the committed player's room, never a write gate.
    const [x,,z]=snapshot?.positions.life_player??[];
    const room=districtLocations.find(room=>Math.abs(x-room.x)<3&&z>=-3.1&&z<=1.9);
    $('host-current-location').textContent='当前位置 · '+(room?.label??(x==null?'待读取':'街区'));
    const primary=['host-coffee','host-buy-lamp','host-place-lamp','host-serve','host-restock','host-clear'].find(id=>available[id]);
    for(const [id,visible] of Object.entries(available)){
      const button=$(id);button.hidden=!visible;button.disabled=!canAct||!visible;
      button.classList.toggle('primary',primary===id);
    }
    $('host-next-hint').textContent=stale?'等待宿主恢复连接后才能继续。'
      :snapshot?.fault?'重启宿主后才能继续。'
      :busy?'宿主正在处理，等待已提交状态。'
      :waiting||unknown?'有请求尚未确认，请核对下方回执；不会自动重发。'
      :({
        'host-serve':'客桌已腾空，可以继续接单。',
        'host-clear':'咖啡店有可回收的杯子，可在下方清桌。',
        'host-restock':'店内库存减少，可在下方从商店补货。',
        'host-coffee':room?.id==='cafe'?'在咖啡店完成制饮、送达和领薪。':'宿主会步行前往咖啡店并完成订单。',
        'host-buy-lamp':room?.id==='shop'?'余额足够，可以购买柜台上的台灯。':'宿主会前往商店购买台灯。',
        'host-place-lamp':'宿主会从商店取灯并放到住宅桌面。'
      })[primary]??(lamp?.installed?'台灯已经放在住宅桌面，可以自由探索。'
        :lamp?.ownerId&&lamp.ownerId!=='life_player'?'台灯已售出，可以自由探索。'
        :lamp&&economy.balance<lamp.price?'余额不足，暂不能购买台灯。':'当前没有可执行交易，可选择地点步行。');
    $('host-schedule').disabled=!enabled;
    $('host-pause').hidden=!snapshot?.autonomy||snapshot.role!=='operator';
    $('host-pause').disabled=!enabled;
    $('host-pause').textContent=(snapshot?.autonomy?.paused?'恢复':'暂停')+(snapshot?.peerState?'两位居民':'居民 A');
    for(const el of $('host-destinations').children)el.disabled=!enabled;
  };
  // A bookmark never contains credentials, object names, diaries or action payloads.
  const bookmark='agentscape.life.host.endpoint';
  try{
    const saved=localStorage.getItem(bookmark);
    if(saved)$('host-url').value=endpoint(saved);
  }catch{/* Storage may be disabled. */}
  function remember(v){
    if(!v.worldKey||v.fault||document.hidden)return;
    const key='agentscape.life.visit.'+v.worldKey+'.'+v.role;
    const current={minute:v.gameMinute,requests:v.playerVersion,served:v.economy?.served,
      cleared:v.economy?.cleared,shipments:v.economy?.shipments};
    for(const [id,state] of [['A',v.autonomy],['B',v.peerState]]){
      if(!state)continue;
      current[id]={verified:state.totals?.verified??0,blocked:state.totals?.blocked??0,practice:state.piano?.sessions??0};
    }
    try{
      const before=JSON.parse(localStorage.getItem(key)??'null');
      if(!snapshot||stale||snapshot.epoch!==v.epoch||$('host-return').hidden){
        const lines=[];
        if(before&&before.minute<=current.minute){
          for(const id of ['A','B']){
            const a=current[id],b=before[id];
            if(!a||!b)continue;
            const ok=a.verified-b.verified,blocked=a.blocked-b.blocked,n=a.practice-b.practice;
            if(ok>=0&&blocked>=0&&n>=0&&(ok||blocked))lines.push('居民 '+id+' 完成 '+ok+' 次行动，受阻 '+blocked+' 次，练琴 '+n+' 次');
          }
          if(current.served>before.served)lines.push('咖啡店新交付 '+(current.served-before.served)+' 杯，最近由'+label[v.economy.lastDelivery.actorId]+'送达');
          if(current.cleared>before.cleared)lines.push('已回收 '+(current.cleared-before.cleared)+' 个杯子');
          if(current.shipments>before.shipments)lines.push(label[v.economy.lastShipment.actorId]+'最近补货 '+v.economy.lastShipment.quantity+' 份');
          const requests=current.requests-before.requests;
          if(requests>0)lines.push('新增 '+requests+' 条玩家请求');
        }
        const node=$('host-return');
        node.textContent='第 '+(Math.floor(v.gameMinute/1440)+1)+' 天 · '+(lines.length?'自上次查看，'+lines.join('。'):'已连接持久街区');
        node.hidden=false;
      }
      if(localStorage.getItem(bookmark)!==connection.url)localStorage.setItem(bookmark,connection.url);
      if(JSON.stringify(before)!==JSON.stringify(current))localStorage.setItem(key,JSON.stringify(current));
    }catch{/* Optional bookmark only. */}
  }
  function show(v){
    remember(v);
    const changed=snapshot&&snapshot.epoch!==v.epoch;
    const a=v.autonomy,last=a?.history.at(-1);
    practice.update(a,v.epoch);
    const names={meet_peer:'与居民 B 会面',practice_piano:'练习钢琴',work_cafe:'咖啡配送',buy_lamp:'购买台灯',place_lamp:'放置台灯',home:'回家',music_hall:'去音乐厅',creation_studio:'去工作室',shop:'去商店',cafe:'去咖啡厅',rest:'休息',wait:'等待',stroll:'散步',explore:'自主探索',experiment:'尝试机械操作'};
    const source={model:'模型',rule:'规则',fallback:'降级'};
    $('host-journal').hidden=!a?.agenda;
    const activity=key=>names[key]??'使用装置';
    const describe=counts=>Object.entries(counts).map(([key,n])=>activity(key)+' ×'+n).join('、');
    const agenda=keys=>keys.map(activity).join(' → ')||'自由活动';
    const lines=a?.agenda?['第 '+(Math.floor(v.gameMinute/1440)+1)+' 天 · 计划 '+agenda(a.agenda)]:[];
    const {intention,places=[],procedures=[],experiment}=a?.exploration??{};
    if(intention)lines.push('自主目标 · '+intention.goal);
    if(intention?.note)lines.push('居民笔记 · '+intention.note);
    const point=coords=>coords.map(n=>n.toFixed(1)).join(', ');
    if(last?.journey)lines.push((last.status==='verified'?'已抵达':'路线受阻')+' · '+point(last.journey.target));
    if(places.length)lines.push('记住的地点 · '+places.map(p=>p.name+' ('+point(p.point)+')').join('、'));
    if(procedures.length)lines.push('学会的操作 · '+procedures.map(p=>p.name+'（'+p.steps.length+' 步）').join('、'));
    if(experiment){
      const progress={requested:'已提出',submitted:'已提交','awaiting-approval':'待审核',rejected:'未通过',unavailable:'暂不可用'};
      lines.push('工坊试验 · '+progress[experiment.status]+' · '+experiment.brief);
    }
    if(a?.profile)lines.push('音乐兴趣 '+a.profile.music+' · 社交倾向 '+a.profile.sociability+' · 好奇心 '+a.profile.curiosity);
    if(a?.bond)lines.push('与居民 B 会面 '+a.bond.meetings+' 次 · 好感 '+a.bond.affinity);
    for(const row of [...(a?.memory?.days??[])].reverse()){
      lines.push(['第 '+(row.day+1)+' 天',describe(row.done),row.partial?'旧存档片段':'收入 '+row.earned+' / 支出 '+row.spent,
        Object.keys(row.blocked).length?'受阻 '+describe(row.blocked):'',row.unfinished.length?'待办 '+agenda(row.unfinished):''].filter(Boolean).join(' · '));
    }
    $('host-days').replaceChildren(...lines.map(text=>{const p=document.createElement('p');p.textContent=text;return p;}));
    $('host-luna').textContent=a?['居民 A · '+(a.paused?'已暂停':'自主运行'),'精力 '+a.energy,'愉悦度 '+a.enjoyment,
      last?activity(last.action)+' · '+source[last.source]+(last.status==='blocked'?' · 受阻':''):'等待首次决策',
      '余额 '+a.balance,'已领薪 '+a.ledger.filter(r=>r.kind==='wage').length+' 次',
      a.lampInstalled?'台灯已放在家中':a.lampOwned?'台灯待取':'尚未购买台灯',
      '模型请求 '+a.calls+'/24'].join(' ｜ '):'';
    const goalText=g=>g?'目标 '+(g.action==='meet_peer'?'会面':'练琴')+' '+g.days+'/'+g.target+' 天':'';
    if(a?.goal)$('host-luna').textContent+=' ｜ '+goalText(a.goal);
    if(v.peerState){
      const b=v.peerState,event=b.history.at(-1);
      const action=event?.action==='meet_peer'?'与居民 A 会面':names[event?.action]??(event?'使用装置':null);
      const status=['居民 B',b.paused?'暂停':action??'等待决策','精力 '+b.energy,goalText(b.goal),'对 A 好感 '+(b.bond?.affinity??0)];
      const row=document.createElement('div');
      row.textContent=status.filter(Boolean).join(' ｜ ');
      $('host-luna').append(row);
    }
    $('badge').textContent='宿主模式 · 已连接';
    $('host-freshness').textContent='已提交快照 · 游戏分钟 '+v.gameMinute+' · 状态序号 '+v.sequence;
    if(v.industry){
      const s=v.industry,p=s.pending;
      const counts=rows=>Object.entries(rows).map(([k,n])=>k+' '+n).join(' · ');
      $('host-batch').textContent='第 '+s.version+' 步 · '+s.status+(p?' · '+label[p.owner]+' → '+label[p.worker]+' '+p.product+' × '+p.quantity+'，单价 '+p.price+'，报酬 '+p.wage:'');
      const named=(rows,describe)=>Object.entries(rows??{}).map(([id,value])=>{
        const split=id.indexOf('/');
        return label[id.slice(0,split)]+' '+describe(id.slice(split+1),value);
      });
      const layouts={0:'四面取用',1:'后侧防落、三面取用',3:'三侧防落、正面取用'};
      const needs=[...(s.requests??[]).map(r=>label[r.buyer]+' 需要'+r.need+
        (r.goal?'（至少开放'+r.goal.access+'面，防护'+r.goal.retain+'面）':'')),
        ...named(s.possessions,(_,item)=>'已有'+item)];
      const feedback=({route:r,rejected})=>{
        const problem=rejected[0];
        const reason=problem==='NPC_CARRY_LOST'?'搬运中脱手':problem==='LIFE_GOOD_UNSUPPORTED'?'放下后失去支撑':
          problem?.startsWith('CARRY_')?'搬运受阻':'试放受阻';
        return (problem?reason+'，扩大台面后通过':'')+(r?' · 取放 '+r.handling+' 步，原路线 '+r.walk+' 步'+
          (r.chosen?'，改走直达路线，试走节省 '+(r.walk-r.direct)+' 步':r.direct!==null?'，对比后保留原路线':''):'');
      };
      for(const g of s.goods??[])needs.push(label[g.maker]+' 已展示'+g.product+' · '+label[g.buyer]+
        (g.learned?' 已复用拾放技能':g.practice.length?' 已观察并独立完成拾放':' 尚未复现')+(g.packed?' · 袋内备用零件 × 1':'')+
        (g.design?' · '+(g.design.edges===undefined?'':layouts[g.design.edges]+' · ')+
          (g.design.rejected.length?'':g.design.turn?'复用加宽结构':'紧凑结构试放通过')+feedback(g.design):''));
      $('host-needs').hidden=!needs.length;
      $('host-needs').textContent=needs.join(' · ');
      $('host-skills').textContent=named(s.skills,(part,n)=>part+'制作 × '+n).join(' · ');
      $('host-materials').textContent='库存 '+counts(s.raw)+'。售出 '+(counts(s.sold)||'暂无')+'。工坊资金 '+
        Object.entries(s.cash).map(([id,n])=>label[id]+' '+n).join(' · ')+'。累计节约 '+s.saved+' 工时，维修 '+s.repaired+' 次，拆解 '+s.recycled+' 次。';
      $('host-tools').textContent=Object.entries(s.tools).map(([id,item])=>{
        const [who,product]=id.split('/');
        return label[who]+' '+product+'工装 · 剩余 '+item.life+' 批 · 已修 '+item.repairs+' 次';
      }).join('。');
      $('host-trades').replaceChildren(...s.history.slice().reverse().map(r=>{
        const li=document.createElement('li');
        li.textContent=r.steps.map((step,i)=>label[step.actor]+' '+step.name+' × '+step.units+'（'+r.lanes[i]+' 路）').join(' → ')+
          '。工时 '+r.manual+' → '+r.elapsed+'，货款 '+r.paid+'，原料 '+r.cost+'，分给'+label[r.worker]+' '+r.wage+
          (r.learned?'，对方已复现工装':'')+(r.copied?'，沿用已有技术':'')+' · '+r.source;
        return li;
      }));
    }
    $('host-role').textContent='身份：'+(v.role==='player'?'玩家':v.role==='operator'?'居民日程管理员':label[v.role]+'（只读）');
    $('host-status').textContent=v.fault?'宿主需重启；禁止写入':changed?'宿主已重启，已读取新会话；不会重发历史请求':'已读取宿主';
    $('host-poses').replaceChildren(...Object.entries(v.positions).map(([id,pos])=>{
      const p=document.createElement('p');p.dataset.pose=id;p.dataset.position=JSON.stringify(pos);p.textContent=label[id]+' '+pos.map(n=>n.toFixed(2)).join(', ');return p;
    }));
    for(const marker of map.querySelectorAll('[data-actor]')){
      const pos=v.positions[marker.dataset.actor];marker.hidden=!pos;
      if(pos){marker.style.left=((pos[0]+19)/38*100)+'%';marker.style.top=((pos[2]+7.5)/15*100)+'%';}
    }
    const lampPosition=v.objects?.shop_lamp?.position;lampMarker.hidden=!lampPosition;
    if(lampPosition){lampMarker.style.left=((lampPosition[0]+19)/38*100)+'%';lampMarker.style.top=((lampPosition[2]+7.5)/15*100)+'%';}
    const list=(id,rows,format)=>$(id).replaceChildren(...rows.map(row=>{
      const item=document.createElement('li');item.dataset.requestId=row.id;item.textContent=format(row);return item;
    }));
    list('host-receipts',v.playerRequests??v.receipts??[],r=>r.id+' · '+r.status+(r.place?' · '+r.place:'')+
      (r.activity==='coffee'?' · 咖啡订单'+(r.wage?' · 工资 +'+r.wage.amount:''):
        r.activity==='buy-lamp'?' · 购买台灯'+(r.purchase?' · 支出 '+r.purchase.amount:''):
        r.activity==='serve'?' · 新订单送达':r.activity==='clear'?' · 咖啡店清桌':r.activity==='restock'?' · 补货 '+(r.quantity??'待确认'):r.activity==='place-lamp'?' · 台灯放置':''));
    const e=v.role==='player'?v.economy:null;
    $('host-order-status').dataset.state=e?.orderStatus??'';
    $('host-order-status').textContent=e?.orderStatus==='completed'?'已送达':e?.orderStatus==='pending'?'待制作':e?.orderStatus??'—';
    $('host-stock').textContent=e?.stock??'—';$('host-wallet').textContent=e?.balance??'—';
    $('host-service').textContent=e?'已送达 '+e.served+' 杯，回收 '+e.cleared+' 个。店内 '+e.stock+' 份，商店余 '+e.reserve+' 份。'+
      (e.lastDelivery?'最近送达 · '+label[e.lastDelivery.actorId]+'。':'')+
      (e.lastShipment?'最近补货 · '+label[e.lastShipment.actorId]+' 运回 '+e.lastShipment.quantity+' 份。':'')+
      (!e.stock?(e.reserve?'店里缺货，可以去商店补货。':'货源已用尽，暂停生产。'):''):'';
    $('host-coffee-proof').textContent=e?.supported?'已提交实体咖啡杯，客桌物理支撑已验证。':e?.orderStatus==='completed'?'首单已交付，首杯已离桌，原工资保留。':e?'尚无已验证送达回执。':'';
    const lamp=e?.lamp,lampState=lamp?.installed?'installed':lamp?.ownerId==='life_player'?'owned':lamp?.ownerId?'sold':lamp?.onCounter?'for-sale':'';
    $('host-lamp-status').dataset.state=lampState;
    $('host-lamp-status').textContent=lamp?.ownerId==='life_resident_a'?(lamp.installed?'居民 A 已放在住宅':'已售给居民 A'):lampState==='installed'?'已放在住宅':lampState==='owned'?'已购买':lampState==='for-sale'?'待购买':'—';
    $('host-lamp-proof').textContent=lamp?.installed?'住宅桌面物理支撑已验证。':lamp?.onCounter?'店内柜台物理支撑已验证。':'';
    $('host-buy-lamp').textContent=lamp?'购买台灯（'+lamp.price+'）':'购买台灯';
    if(v.role==='player'&&actionIntent?.worldKey===v.worldKey&&actionIntent?.url===connection?.url){
      const receipt=v.playerRequests?.find(r=>r.id===actionIntent.id);
      actionIntent.resolved=receipt?.status==='verified';
      $('host-intent').textContent='请求 '+actionIntent.id+' · '+(receipt?.status??'未确认；宿主尚无该请求回执')+' · 不自动重发';
    }
    list('host-events',v.events??[],r=>r.label+' · '+r.status);
    if(projection?.view){
      try{projection.view.update(v.positions,v.objects??{});}catch{disposeProjection();}
    }
    const first=!snapshot;
    snapshot=v;stale=false;
    if(first)mountProjection(connection);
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
  function failed(error){
    stale=true;
    if(snapshot){
      $('badge').textContent='宿主模式 · 状态过期';
      $('host-freshness').textContent='状态过期；显示最后一次提交，不是实时位置';
      $('host-status').textContent=error.status===401?'宿主令牌已失效，请断开后使用新令牌连接。'
        :'暂时无法读取宿主，恢复后会自动刷新；不会重发操作。';
    }else{
      connection?.controller.abort();connection=null;
      $('badge').textContent='宿主模式 · 未连接';
      $('host-freshness').textContent='尚无已验证位置';
      $('host-status').textContent=error.status===401?'连接失败：令牌无效，请确认使用对应的宿主角色令牌后重试。'
        :error.message.startsWith('仅接受')?'连接失败：'+error.message+'，例如 http://127.0.0.1:39016。'
        :'连接失败：请确认宿主已启动、地址端口和页面源配置正确，再输入令牌重试。';
    }
    controls();
  }
  async function refresh(){
    const c=connection;if(!c||c.reading||busy)return;c.reading=true;
    try{
      const v=await request(c,'state');
      if(connection!==c)return;
      if(!v||!['player','operator',...residents].includes(v.role)||typeof v.epoch!=='string'||
        !Number.isSafeInteger(v.sequence)||!Number.isSafeInteger(v.gameMinute)||!v.positions||
        !Object.values(v.positions).every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))throw Error('LIFE_INVALID_SNAPSHOT');
      if(snapshot?.worldKey&&snapshot.worldKey!==v.worldKey){
        disconnect();$('host-status').textContent='宿主已切换街区，请确认后重新连接。';return;
      }
      if(snapshot?.epoch===v.epoch&&(v.sequence<snapshot.sequence||v.gameMinute<snapshot.gameMinute))return;
      show(v);
    }catch(e){if(connection===c)failed(e);}
    finally{c.reading=false;}
  }
  function disconnect(){
    practice.close();
    $('host-return').hidden=true;$('host-return').textContent='';
    connection?.controller.abort();disposeProjection();connection=null;snapshot=null;stale=true;busy=false;
    $('badge').textContent='宿主模式 · 未连接';$('host-status').textContent='已断开，本地模式未启动';
    $('host-freshness').textContent='尚无已验证位置';
    for(const m of map.querySelectorAll('[data-actor]'))m.hidden=true;
    $('host-journal').hidden=true;
    for(const id of ['host-batch','host-materials','host-tools','host-trades','host-days','host-luna','host-poses','host-events','host-receipts','host-role','host-intent'])$(id).replaceChildren();
    $('host-order-status').dataset.state='';
    for(const id of ['host-order-status','host-stock','host-wallet'])$(id).textContent='—';
    $('host-service').textContent='';$('host-coffee-proof').textContent='';lampMarker.hidden=true;
    $('host-lamp-status').dataset.state='';$('host-lamp-status').textContent='—';$('host-lamp-proof').textContent='';controls();
  }
  $('host-connect').onsubmit=e=>{
    e.preventDefault();if(connection)return;
    try{
      connection={url:endpoint($('host-url').value.trim()),token:$('host-token').value.trim(),controller:new AbortController()};
      $('host-token').value='';
      $('badge').textContent='宿主模式 · 连接中';$('host-status').textContent='正在读取宿主状态…';
      controls();void refresh();
    }catch(e){failed(e);}
  };
  $('host-disconnect').onclick=disconnect;
  async function write(operation,place){
    const c=connection,v=snapshot;if(!c||!v||busy||stale||v.fault)return;
    const id=crypto.randomUUID();
    const body=operation==='walk'?{id,epoch:v.epoch,expectedVersion:v.playerVersion,place}
      :economyActions.has(operation)?{id,epoch:v.epoch,expectedVersion:v.playerVersion}
      :{id,epoch:v.epoch,expectedRevision:v.revision,residentId:$('host-resident').value,activity:$('host-activity').value,dueMinute:v.gameMinute};
    if(economyActions.has(operation))actionIntent={url:c.url,worldKey:v.worldKey,id,resolved:false};
    else if(actionIntent?.resolved)actionIntent=null;
    busy=true;controls();$('host-intent').textContent='请求 '+id+' · 正在等待，不会自动重发';
    try{
      const result=await request(c,operation,body);
      if(connection===c)$('host-intent').textContent='请求 '+id+' · '+result.status;
    }catch(e){
      if(connection===c){
        if(economyActions.has(operation)&&e.status===400&&economyRejections.has(e.code)){
          actionIntent=null;$('host-intent').textContent='请求 '+id+' · 宿主未接纳（'+e.code+'），刷新后可核对状态，不自动重发';
        }else $('host-intent').textContent='请求 '+id+' · 未确认，请核对宿主回执，不自动重试';
        failed(e);
      }
    }finally{
      if(connection===c){busy=false;controls();void refresh();}
    }
  }
  for(const action of ['serve','restock','clear'])$('host-'+action).onclick=()=>void write(action);
  $('host-coffee').onclick=()=>void write('coffee');
  $('host-buy-lamp').onclick=()=>void write('buy-lamp');
  $('host-place-lamp').onclick=()=>void write('place-lamp');
  $('host-advance').onclick=async()=>{
    const c=connection,v=snapshot;
    if(!c||busy||stale||!v?.industry||v.role!=='operator')return;
    busy=true;controls();
    try{await request(c,'industry',{epoch:v.epoch,version:v.industry.version});}
    catch{if(connection===c)$('host-intent').textContent='工坊状态已变化或暂时不可用，请刷新后核对';}
    finally{if(connection===c){busy=false;controls();void refresh();}}
  };
  $('host-pause').onclick=async()=>{
    const c=connection,v=snapshot;
    if(!c||busy||stale||!v?.autonomy||v.role!=='operator')return;
    busy=true;controls();
    try{await request(c,'pause',{epoch:v.epoch,paused:!v.autonomy.paused});}
    catch{if(connection===c)$('host-intent').textContent='切换失败，请核对居民状态';}
    finally{if(connection===c){busy=false;controls();void refresh();}}
  };
  $('host-schedule').onclick=()=>void write('schedule');
  timer=setInterval(()=>void refresh(),1000);controls();
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&connection){stale=true;controls();void refresh();}
  });
  addEventListener('pagehide',()=>{clearInterval(timer);timer=null;disconnect();});
  addEventListener('pageshow',()=>{if(timer===null)timer=setInterval(()=>void refresh(),1000);});
}
