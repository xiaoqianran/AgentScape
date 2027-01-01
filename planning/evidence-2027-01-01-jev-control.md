# 实时决策技术审查的复现记录

2027-01-01 · `aa875b9a` · Windows PowerShell · Node.js 24.24.0 · Vitest 5.1.0

[返回技术审查](jev-control-technical-review-2027-01-01.md) · [返回长期路线](jev-realtime-control-2027-01-01.md)

此页用于复核原有入口。新控制方式使用[独立基准和结果](jev-movement-refactor-2027-01-01.md)，便于并排比较。

## 范围和运行条件

在已安装仓库依赖的项目根目录执行。用例调用本地模块，在内存中创建独立的配送站，不打开玩家存档。没有真实模型请求、渲染帧率测量、实时麦克风或 GPU 推理。旧版本和新版本应分别运行，先保留原始测量，再解释差异。

每个物理条件从 [createParallelDepot](../examples/parallel-depot/world.js) 新建的世界开始，已预热 120 个固定步。A 与 B 初始位于 x = −4 和 4，z = 3.2，单位米。每步之后让出一次 Node 事件循环。指定的频率用 60 个仿真步每秒换算，实际墙钟可能更快或更慢。输出 `TRIAL` 后依次是 A 至 E 五组。每组条件重复三次。

| 组 | 如何读输出 |
| --- | --- |
| A · 重发 | `every` 为重发间隔步数，0 表示只发一次。`at120` 是第 120 步的水平净位移。`arrived` 要求到达请求目标，超过 900 步就截断，不外推 |
| B · 取消 | 第 30 步后取消 A。`idle` 为移动系统首次空闲，`receipt` 为旧 Job 首次结束，`admitted` 为新 Job 首次获准，起点均为请求取消。每步试一次，记录实际拒绝次数 |
| C · 分段 | A 从取消到反向位移超过 1 cm 记为 `reversed`。B 从开始到 z 首次不大于 −1.42 m 记为 `doneB`。这是接近终点的位置指标，最终成功另查两份 Job。全程终态步数为 `all` |
| D · 感知 | 同一时刻三次独立观察，对比一次观察复制三份。分别计时间线发声、感知报告事件、每份观察中可闻提示数 |
| E · 手臂 | 用回执中的眼睛、瞄准点和首次命中距离还原近似表面点。再次调用当前两段骨骼估算，保留原回执。该点尚未经手部碰撞、手指与承重验证 |
| F · 策略 | 在固定合成输入下比较规则、Utility 和 GOAP。默认 GOAP 额外允许社交动作，另将社交偏好设为零以对齐候选。只比较第一选择，无环境奖励结论 |
| G · 表达范围 | 使用仓库已有的 16 条匿名提案，规范化后按字段分类。只计提案形状，无法反推模型能力上限 |

## 在 PowerShell 中复现 A 至 G

以下整段可以直接运行。A 的低层调用只用于在隔离场景中测量替换语义，产品动作仍走角色授权路径。B 的逐步重试只用于找到第一步获准的时刻。

```powershell
@'
import { createParallelDepot,A,B } from './examples/parallel-depot/world.js';
import { setImmediate as flush } from 'node:timers/promises';
const nav=(actor,z)=>({actor,action:'navigate',position:[actor===A?-4:4,0,z]});
const gap=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const step=async s=>{s.step();await flush()};

for(let trial=1;trial<=3;trial++){
  console.log('TRIAL',trial)
  // A. Repeat the identical low-level route. No actor job is active.
  for (const every of [0,30,12,6,1]){
    const f=await createParallelDepot(),{scene:s,world:w}=f.host
    try{
      const to=nav(A,-1.6).position,p=()=>w.physics.getPosition(A),start=p(),t0=w.simulation.tick
      let calls=0,cancels=0,arrived=0,at120=null
      for(let i=0;i<900&&!arrived;i++){
        if(i===0||(every&&i%every===0)){
          calls++
          w.locomotion.navigate(A,to).then(r=>{
            if(r.status==='cancelled'&&r.reason==='REPLACED')cancels++
            else if(r.status==='arrived'&&r.targetReached)arrived=w.simulation.tick-t0
            else if(r.reason!=='RUNTIME_DISPOSED')throw Error(r.reason||r.status)
          })
        }
        await flush()
        if(!arrived)await step(s)
        if(i===119)at120=gap(p(),start)
      }
      console.log({every,calls,cancels,arrived:arrived||'>900',at120,dist:gap(p(),start),error:gap(p(),to)})
    }finally{f.close()}
  }

  // B. After cancelling A, measure actual readmission, including immediate attempts.
  for (const z of [null,1,-1.6]){
    const f=await createParallelDepot(),{scene:s,world:w}=f.host
    try{
      const a=s.interactActor(nav(A,-1.6)), b=z===null?null:s.interactActor(nav(B,z))
      for(let i=0;i<30;i++) await step(s)
      const p=()=>w.physics.getPosition(A), stopped=p(), was=w.locomotion.status(A).status
      if(!s.cancelJob(a.id).cancellationRequested) throw Error('cancel failed')
      let next, refused=0, maxDrift=0, idle=-1, receipt=-1, admitted=-1
      for(let i=0;i<360;i++){
        maxDrift=Math.max(maxDrift,gap(stopped,p()))
        if(idle<0&&!w.locomotion.isBusy(A))idle=i
        if(receipt<0&&s.getJob(a.id).status!=='running')receipt=i
        try{next=s.interactActor(nav(A,4.4));admitted=i;break}
        catch(e){if(e.code!=='SCENE_BUSY'&&e.message!=='SCENE_BUSY')throw e;refused++}
        await step(s)
      }
      if(!next)throw Error('did not release')
      for(let i=0;i<360&&s.getJob(next.id).status==='running';i++) await step(s)
      console.log({z,was,idle,receipt,admitted,refused,maxDrift,old:s.getJob(a.id).status,
        other:b&&s.getJob(b.id).status,Bz:w.physics.getPosition(B)[2],new:s.getJob(next.id).status})
    }finally{f.close()}
  }

  // C. Compare two legs in one job to two independently committed jobs.
  for(const mode of ['straight','route','split']){
    const f=await createParallelDepot(),{scene:s,world:w}=f.host
    try{
      const h0=w.history.undoStack.length,t0=w.simulation.tick
      const a=s.interactActor(nav(A,-1.6))
      let b=s.interactActor(mode==='route'?{action:'navigate_route',actor:B,positions:[[4,0,1],[4,0,-1.6]]}:nav(B,mode==='split'?1:-1.6))
      for(let i=0;i<30;i++)await step(s)
      s.cancelJob(a.id)
      const stop=w.physics.getPosition(A)
      let next,admitted=-1,reversed=-1,doneB=-1
      for(let i=0;i<460;i++){
        const t=w.simulation.tick-t0
        if(!next&&s.getJob(a.id).status!=='running'){
          if(mode==='split'){
            if(s.getJob(b.id).status!=='succeeded')throw Error('first leg')
            b=s.interactActor(nav(B,-1.6))
          }
          next=s.interactActor(nav(A,4.4))
          admitted=t-30
        }
        if(reversed<0&&w.physics.getPosition(A)[2]-stop[2]>.01)reversed=t-30
        if(doneB<0&&w.physics.getPosition(B)[2]<=-1.42)doneB=t
        if(next&&[next,b].every(j=>s.getJob(j.id).status==='succeeded'))break
        await step(s)
      }
      console.log({mode,admitted,reversed,doneB,all:w.simulation.tick-t0,history:w.history.undoStack.length-h0,
        old:s.getJob(a.id).status,peer:s.getJob(b.id).status,new:s.getJob(next.id).status})
    }finally{f.close()}
  }

  // D. Compare three observations to three consumers of one observation.
  for (const sampling of ['independent','shared']){
    const f=await createParallelDepot(),{scene:s,world:w}=f.host
    try{
      let emitted=0,heard=0
      w.events.on('timeline.sound',()=>emitted++)
      w.events.on('perception.sound',()=>heard++)
      const j=s.interactActor(nav(A,-1.6))
      w.timeline.schedule(w.simulation.tick+12,{kind:'sound',source:'west-parcel',category:'hint',radius:12,ticks:3})
      for(let i=0;i<12;i++)await step(s)
      const take=()=>s.observeAgents({actorIds:[A],view:'actor'}).observations[0]
      const snapshot=take()
      const copies=Array.from({length:3},(_,i)=>i>0&&sampling==='independent'?take():structuredClone(snapshot))
      let inspect
      try{s.inspectPhysics({id:A});inspect='ok'}catch(e){inspect=e.code||e.message}
      console.log({sampling,emitted,heard,job:s.getJob(j.id).status,inspect,
        ticks:copies.map(x=>x.tick),hints:copies.map(x=>x.sounds.filter(s=>s.category==='hint').length)})
      for(let i=0;i<180&&s.getJob(j.id).status==='running';i++)await step(s)
      if(s.getJob(j.id).status!=='succeeded') throw Error('motion failed')
    }finally{f.close()}
  }

  // E. Reconstruct the approximate surface hit from the original pre-pickup ray.
  for (const z of [null,-2.3,-2.55,-2.75]){
    const f=await createParallelDepot(),{scene:s,world:w}=f.host
    try{
      const run=async input=>{
        const j=s.interactActor(input)
        for(let i=0;i<620&&s.getJob(j.id).status==='running';i++)await step(s)
        return s.getJob(j.id)
      }
      const leg=z===null?null:await run(nav(A,z))
      const j=await run({action:'invoke',actor:A,target:'west-parcel',name:'pickup',source:'native-physics',args:{}})
      const v=j.result.verification,e=v.evidence
      const r=e.reach,{eye,aim,hit}=r.lineOfSight
      if(hit.id!=='west-parcel')throw Error(hit.id)
      const d=aim.map((x,i)=>x-eye[i])
      const surface=d.map((v,i)=>eye[i]+v*hit.distance/Math.hypot(...d))
      const alt=w.interactions.approach.reachStatus(A,surface,r.position)
      console.log({z,leg:leg?.status,pick:j.status,v:v.status,actualZ:r.position[2],range:r.inRange,
        aimM:r.reach.distance,maxM:r.reach.maxReach,aimOK:r.reach.reachable,hitM:alt.distance,hitOK:alt.reachable,
        kind:e.evidenceKind,physics:e.physicsVerified,grasp:e.graspVerified})
    }finally{f.close()}
  }
}

import {initial,plan,choose} from './apps/life/domain/residents/ResidentRuntime.mjs'
import {defaultProfile} from './apps/life/domain/residents/ResidentPlanner.mjs'
import {withResidentOffers} from './apps/life/domain/residents/ResidentAffordances.mjs'
const tally=new Map();let differentSet=0
for(const energy of [20,45,85])for(const enjoyment of [5,45,90])
for(const location of ['street','home','music_hall'])for(const funds of ['none','work','buy','place'])
for(const score of (energy<=25?[0]:[0,59,60,61,95])){
  const state={...initial(),energy,enjoyment}
  const finance=funds==='none'?undefined:{balance:funds==='work'?0:20,price:15,wage:12,lampAvailable:funds!=='place',
    canWork:funds==='work',canBuy:funds==='buy',canPlace:funds==='place'}
  const action='use:book:read@1.0.0'
  const add=p=>withResidentOffers(p,energy<=25||!score?[]:[{action,score,need:'curiosity',approach:false}])
  const regular=add(plan(state,0,location,finance))
  const rule=(await choose(regular)).action
  const util=(await choose(regular,'utility')).action
  const g=add(plan({...state,profile:defaultProfile},0,location,finance,defaultProfile))
  const ctrl={...defaultProfile,sociability:0}
  const gc=add(plan({...state,profile:ctrl},0,location,finance,ctrl))
  if(JSON.stringify(regular.view.actions)!==JSON.stringify(gc.view.actions))throw Error('eligibility')
  const goap=gc.choice
  const o=add(plan(state,0,location,finance,undefined,{position:[0,0,0]}))
  if(energy>25 && (o.choice!=='wait'||o.view.preferred||(score&&!o.view.actions.includes(action))))throw Error('open')
  if(energy>25 && JSON.stringify(regular.view.actions)!==JSON.stringify(g.view.actions)){
    if(JSON.stringify(g.view.actions.filter(a=>a!=='meet_peer'))!==JSON.stringify(regular.view.actions))throw Error('unexpected difference')
    differentSet++
  }
  const key=energy<=25?'tired':score
  const x=tally.get(key)??{n:0,sameUtility:0,sameGOAP:0,defaultPick:0,ruleOffer:0,utilOffer:0,goapOffer:0,single:0}
  x.n++;x.single+=regular.view.actions.length===1;x.sameUtility+=rule===util;x.sameGOAP+=rule===goap
  x.defaultPick+=g.choice===action;x.ruleOffer+=rule===action;x.utilOffer+=util===action;x.goapOffer+=goap===action;tally.set(key,x)
}
console.table(Object.fromEntries(tally))
console.log({differentSet})
import { readFileSync } from 'node:fs'
import {normalizeProposal} from './apps/life/domain/residents/ResidentPolicy.mjs'
const records = JSON.parse(readFileSync('tests/fixtures/life-policy-blind-proposals.json','utf8'))
const rows=records.map(({actor,minute,proposal})=>{
  const p=normalizeProposal(proposal)
  const key=p.actionId?(Object.keys(p).length===1?'bare':'plus'):(p.moveTo?'move':p.repeat?'repeat':p.trySteps?'experiment':'other')
  return {actor,minute,key}
})
console.table(Object.fromEntries(['bare','plus','move','repeat','experiment','other'].map(k=>[k,rows.filter(r=>r.key===k).length])))
'@ | node --input-type=module -
```

## 原有测试的回归范围

第一组覆盖 15 个文件 114 项，第二组覆盖 6 个文件 39 项。运行时均通过。它们是现有行为的回归证据，不能替代技术审查中提出的新验收条件。

```powershell
node node_modules/vitest/vitest.mjs run --no-cache --maxWorkers=1 --reporter=dot tests/world/simulation-session.test.js tests/world/npc-decision-scheduler.test.js tests/world/world-npc-system.test.js tests/world/npc-mission.test.js tests/world/npc-replay-journal.test.js tests/world/locomotion-system.test.js tests/world/passage-traffic.test.js tests/world/two-bone-ik.test.js tests/integration/parallel-actor-actions.test.js tests/integration/planetarium-seat-posture.test.js tests/server/life-policy-lifecycle.test.js tests/server/life-decision-protocol.test.js tests/server/life-utility.test.js tests/server/life-goap.test.js tests/integration/audio-decision-client.test.js
node node_modules/vitest/vitest.mjs run --no-cache --maxWorkers=1 --reporter=dot tests/world/world-timeline.test.js tests/world/world-perception.test.js tests/integration/hearing-handoff.test.js tests/world/interaction-pickup-plan.test.js tests/world/interaction-approach.test.js tests/world/interaction-evidence.test.js
```
