import {useEffect,useRef,useState} from 'react';
import {NpcReplayPanel} from './NpcReplayPanel.js';
import type {z} from 'zod';
import {npcPlanCatalogSchema,npcPlanDraftSchema,reviewNpcPlan} from '../../../../modules/world/runtime/NpcPlanCatalog.js';
import {npcRepairContextSchema,reviewNpcRepairChoice,type npcRepairProposalSchema} from '../../../../modules/world/runtime/NpcRepair.js';
import {RemoteAgentClient} from '../../agent/RemoteAgentClient.js';
import {teamGoalSchema,type teamProgressSchema} from '../../../../modules/world/runtime/NpcTeamCoordinator.js';
import {missionGoalSchema,type missionProgressSchema} from '../../../../modules/world/runtime/NpcMission.js';
import {MAX_SURVEY_MEMORY_TICKS,type npcConfigSchema,type npcStateSchema} from '../../../../modules/world/runtime/WorldNpcSystem.js';
type NpcConfig=z.input<typeof npcConfigSchema>;
type Tier='foreground'|'normal'|'background';
type MissionStatus={status:string;goals:Array<z.output<typeof missionProgressSchema>[number]&{status:string}>};
type TeamStatus={status:string;tasks:Array<z.output<typeof teamProgressSchema>['tasks'][number]&{status:string;mission?:MissionStatus}>};
type NpcStatus={actors:Array<z.output<typeof npcStateSchema>&{actorId:string;inFlight:boolean;effectiveTier:Tier;mission?:MissionStatus;team?:TeamStatus;teamAssignment?:{leaderId:string;taskId:string}}>};
type Vec3=[number,number,number];
type PlanDraft=z.output<typeof npcPlanDraftSchema>&{status:string;catalogTruncated:boolean};
type ReviewedPlan={actorId:string;revision:number;draft:PlanDraft;config:NpcConfig|null;replacesPolicy:boolean};
type ReviewedRepair={actorId:string;revision:number;reason:string;proposal:z.output<typeof npcRepairProposalSchema>|null;waypointId?:string};

const defaults={intervalTicks:30,memoryTicks:300,speed:1.6,radius:12,horizontalFov:120,verticalFov:90};
const outcomes:Record<string,string>={idle:'待命',arrived:'已到达',unreachable:'不可达',blocked:'受阻',cancelled:'已取消',error:'错误',observed:'已观察','not-visible':'目标不可见',holding:'保持距离'};
const tierNames:Record<Tier,string>={foreground:'重点',normal:'常规',background:'后台'};
const missionStates:Record<string,string>={running:'进行中',completed:'已完成',failed:'未完成',ready:'就绪',waiting:'等待依赖',blocked:'依赖失败'};
const message=(cause:unknown)=>cause instanceof Error?cause.message:String(cause);
type ResourceWait=NonNullable<z.output<typeof missionProgressSchema>[number]['resourceWait']>;
const waitNames:Record<ResourceWait['reason'],string>={
  'actor-reserved':'角色预约','actor-navigating':'外部导航','target-reserved':'目标预约',
  'payload-held':'载荷已被持有','object-settling':'物体稳定中','joint-busy':'关节操作中',
  'worker-busy':'工作角色忙碌','worker-cargo':'工作角色已有载荷'
};
const waitText=(wait:ResourceWait)=>waitNames[wait.reason]+' · '+wait.resourceId+
  (wait.ownerId?' · 占用者 '+wait.ownerId:'')+' · '+wait.ticks+'/3600 tick'+(wait.cycle?' · 循环等待 '+wait.cycle.join(' → '):'');
export function NpcPanel({commands,selectedId}:{commands:any;selectedId?:string|null}){
  const [open,setOpen]=useState(false),[status,setStatus]=useState<NpcStatus|null>(null);
  const [actor,setActor]=useState(''),[kind,setKind]=useState<NpcConfig['goal']['kind']>('watch');
  const [target,setTarget]=useState(''),[points,setPoints]=useState('0, 0, 0'),[surveyTargets,setSurveyTargets]=useState('');
  const [missionGoals,setMissionGoals]=useState(JSON.stringify([{id:'arrival',kind:'visit',destinations:[[0,0,0],[2,0,0]]}],null,2));
  const [teamTasks,setTeamTasks]=useState(JSON.stringify([{id:'survey',candidates:['scout'],mission:{kind:'mission',goals:[{id:'arrival',kind:'visit',destinations:[[0,0,0]]}]}}],null,2));
  const [config,setConfig]=useState(defaults),[distance,setDistance]=useState(2),[dwell,setDwell]=useState(60),[enabled,setEnabled]=useState(true);
  const [autoRepair,setAutoRepair]=useState(false);
  const [scheduleMode,setScheduleMode]=useState<'default'|'priority'|'distance'>('default'),[tier,setTier]=useState<Tier>('normal');
  const [focusId,setFocusId]=useState(''),[nearDistance,setNearDistance]=useState(8),[farDistance,setFarDistance]=useState(24);
  const [revision,setRevision]=useState<number|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [prompt,setPrompt]=useState(''),[reviewed,setReviewed]=useState<ReviewedPlan|null>(null),[planning,setPlanning]=useState(false);
  const [reviewedRepair,setReviewedRepair]=useState<ReviewedRepair|null>(null);
  const planningController=useRef<AbortController|null>(null);
  const generation=useRef(0),lock=useRef(false);
  const actors:{id:string}[]=commands?.listActors?.().agents??[];
  const current=actors.some(a=>a.id===actor)?actor:actors[0]?.id??'';
  const row=status?.actors.find(a=>a.actorId===current);
  const read=async()=>{
    const token=generation.current;
    try{const result=await commands.npc({operation:'status'});if(token===generation.current){setStatus(result.value);setRevision(result.revision);setError('');}}
    catch(cause){if(token===generation.current)setError(message(cause));}
  };
  useEffect(()=>{generation.current++;planningController.current?.abort();planningController.current=null;lock.current=false;setBusy(false);setPlanning(false);setReviewed(null);setReviewedRepair(null);setPrompt('');setStatus(null);setRevision(null);setError('');setActor('');setAutoRepair(false);if(open&&commands?.npc)void read();return()=>{generation.current++;planningController.current?.abort();};},[commands,open]);
  const load=()=>{
    if(!row)return;
    const c=row.config;setKind(c.goal.kind);setEnabled(c.enabled!==false);setAutoRepair(c.autoRepair==='local');
    setScheduleMode(c.scheduling?.kind??'default');
    if(c.scheduling?.kind==='priority')setTier(c.scheduling.tier);
    if(c.scheduling?.kind==='distance'){
      setFocusId(c.scheduling.focusId);setNearDistance(c.scheduling.nearDistance);setFarDistance(c.scheduling.farDistance);
    }
    setConfig({intervalTicks:c.intervalTicks,memoryTicks:c.memoryTicks,speed:c.speed,radius:c.radius,horizontalFov:c.horizontalFov??360,verticalFov:c.verticalFov??180});
    if(c.goal.kind==='patrol'){setPoints(c.goal.waypoints.map(p=>p.join(', ')).join('\n'));setDwell(c.goal.dwellTicks);}
    else if(c.goal.kind==='survey')setSurveyTargets(c.goal.targetIds.join('\n'));
    else if(c.goal.kind==='mission')setMissionGoals(JSON.stringify(c.goal.goals,null,2));
    else if(c.goal.kind==='team')setTeamTasks(JSON.stringify(c.goal.tasks,null,2));
    else {setTarget(c.goal.targetId);if(c.goal.kind==='follow')setDistance(c.goal.distance??2);}
  };
  const run=async(operation:'set'|'remove')=>{
    if(lock.current||!current||revision===null)return;
    const token=generation.current;lock.current=true;setBusy(true);setReviewed(null);setReviewedRepair(null);setError('');
    try{
      let request:unknown={operation:'remove',actorId:current};
      if(operation==='set'){
        const waypoints=points.trim().split(/\r?\n/).map(line=>line.split(',').map(v=>v.trim()===''?NaN:Number(v)));
        if(kind==='patrol'&&(!waypoints.length||waypoints.some(p=>p.length!==3||p.some(v=>!Number.isFinite(v)))))throw new Error('每行输入三个逗号分隔的有限坐标');
        const targetIds=surveyTargets.split(/\r?\n/).map(value=>value.trim()).filter(Boolean);
        if(kind==='survey'&&(!targetIds.length||targetIds.length>32||new Set(targetIds).size!==targetIds.length||targetIds.includes(current)))
          throw new Error('请输入 1–32 个不同的目标实体，每行一个 ID，不可包含当前角色');
        if(kind!=='patrol'&&kind!=='survey'&&kind!=='mission'&&kind!=='team'&&(!target.trim()||target.trim()===current))throw new Error('请选择其他实体作为目标');
        const goal:NpcConfig['goal']=kind==='patrol'?{kind,waypoints:waypoints as Vec3[],dwellTicks:dwell}:kind==='survey'?{kind,targetIds}:kind==='mission'?missionGoalSchema.parse({kind,goals:JSON.parse(missionGoals)}):kind==='team'?teamGoalSchema.parse({kind,tasks:JSON.parse(teamTasks)}):kind==='follow'?{kind,targetId:target.trim(),distance}:{kind,targetId:target.trim()};
        if(scheduleMode==='distance'&&(!focusId.trim()||focusId.trim()===current||!Number.isFinite(nearDistance)||!Number.isFinite(farDistance)||nearDistance<0||nearDistance>=farDistance||farDistance>10000))
          throw new Error('请选择其他焦点实体，且近距离小于远距离（0–10000 m）');
        const scheduling:NpcConfig['scheduling']=scheduleMode==='priority'?{kind:'priority',tier}:
          scheduleMode==='distance'?{kind:'distance',focusId:focusId.trim(),nearDistance,farDistance}:undefined;
        request={operation:'set',actorId:current,config:{...config,goal,enabled,...(autoRepair&&(kind==='mission'||kind==='team')?{autoRepair:'local'}:{}),...(scheduling?{scheduling}:{})}};
      }
      const result=await commands.npc(request,{expectedRevision:revision});
      if(token===generation.current){setStatus(result.value);setRevision(result.revision);}
    }catch(cause){if(token===generation.current)setError(message(cause));}
    finally{if(token===generation.current){lock.current=false;setBusy(false);}}
  };
  const plan=async()=>{
    if(lock.current||!current||!prompt.trim()||prompt.trim().length>6000)return;
    const token=generation.current,requestPrompt=prompt.trim(),controller=new AbortController();
    planningController.current=controller;lock.current=true;setBusy(true);setPlanning(true);setReviewed(null);setReviewedRepair(null);setError('');
    try{
      const observation=await commands.npc({operation:'catalog',actorId:current});
      if(controller.signal.aborted||token!==generation.current)return;
      const catalog=npcPlanCatalogSchema.parse(observation.value);
      const raw=await new RemoteAgentClient().planNpc(requestPrompt,catalog,{signal:controller.signal});
      if(controller.signal.aborted||token!==generation.current)return;
      const draft=reviewNpcPlan(requestPrompt,{goal:raw.goal,complete:raw.complete,requirements:raw.requirements,unresolved:raw.unresolved},catalog);
      let proposed:NpcConfig|null=null,replacesPolicy=false;
      if(draft.status==='draft'&&draft.goal){
        const preview=await commands.npc({operation:'preview',actorId:current,config:{goal:draft.goal}},{expectedRevision:observation.revision});
        if(preview.value?.valid!==true)throw new Error('NPC_PLAN_PREVIEW_FAILED');
        proposed=preview.value.config;replacesPolicy=preview.value.replacesPolicy===true;
      }
      if(!controller.signal.aborted&&token===generation.current)setReviewed({actorId:current,revision:observation.revision,draft,config:proposed,replacesPolicy});
    }catch(cause){
      if(token===generation.current&&!controller.signal.aborted)setError('AI 规划失败：'+message(cause)+'。需启用本机 Agent Host 并配置模型；世界变更后请重新生成。');
    }finally{
      if(token===generation.current){planningController.current=null;lock.current=false;setBusy(false);setPlanning(false);}
    }
  };
  const applyPlan=async()=>{
    if(lock.current||!reviewed?.config||reviewed.actorId!==current)return;
    const token=generation.current;lock.current=true;setBusy(true);setError('');
    try{
      const result=await commands.npc({operation:'apply-plan',actorId:current,config:reviewed.config,allowReplace:reviewed.replacesPolicy},{expectedRevision:reviewed.revision});
      if(token===generation.current){setStatus(result.value);setRevision(result.revision);setReviewed(null);setReviewedRepair(null);}
    }catch(cause){if(token===generation.current){setReviewed(null);setError('应用失败：'+message(cause)+'。请重新生成草案。');}}
    finally{if(token===generation.current){lock.current=false;setBusy(false);}}
  };
  const planRepair=async()=>{
    if(lock.current||!current)return;
    const token=generation.current,controller=new AbortController();
    planningController.current=controller;lock.current=true;setBusy(true);setPlanning(true);setReviewed(null);setReviewedRepair(null);setError('');
    try{
      const observed=await commands.npc({operation:'repair-context',actorId:current});
      if(controller.signal.aborted||token!==generation.current)return;
      const context=npcRepairContextSchema.parse(observed.value);
      const raw=context.candidates.length?await new RemoteAgentClient().repairNpc(context,{signal:controller.signal}):
        {candidateId:null,reason:'当前没有通过直接导航检查的恢复位置。'};
      if(controller.signal.aborted||token!==generation.current)return;
      const draft=reviewNpcRepairChoice(context,{candidateId:raw.candidateId,reason:raw.reason});
      let waypointId;
      if(draft.proposal){
        const preview=await commands.npc({operation:'preview-repair',actorId:current,proposal:draft.proposal},{expectedRevision:observed.revision});
        if(preview.value?.valid!==true)throw new Error('NPC_REPAIR_PREVIEW_FAILED');
        waypointId=preview.value.history.waypointId;
      }
      if(!controller.signal.aborted&&token===generation.current)setReviewedRepair({actorId:current,revision:observed.revision,reason:draft.reason,proposal:draft.proposal,waypointId});
    }catch(cause){if(token===generation.current&&!controller.signal.aborted)setError('恢复规划不可用：'+message(cause)+'。仅支持终止失败、空闲且无载荷的安全导航/观察目标。');}
    finally{if(token===generation.current){planningController.current=null;lock.current=false;setBusy(false);setPlanning(false);}}
  };
  const applyRepair=async()=>{
    if(lock.current||!reviewedRepair?.proposal||reviewedRepair.actorId!==current)return;
    const token=generation.current;lock.current=true;setBusy(true);setError('');
    try{
      const result=await commands.npc({operation:'apply-repair',actorId:current,proposal:reviewedRepair.proposal},{expectedRevision:reviewedRepair.revision});
      if(token===generation.current){setStatus(result.value);setRevision(result.revision);setReviewedRepair(null);}
    }catch(cause){if(token===generation.current){setReviewedRepair(null);setError('恢复应用失败：'+message(cause)+'。请重新检查当前失败状态。');}}
    finally{if(token===generation.current){lock.current=false;setBusy(false);}}
  };
  const toggleAutoRepair=async()=>{
    if(lock.current||!row||row.teamAssignment||revision===null)return;
    const token=generation.current,enabled=row.config.autoRepair!=='local';
    lock.current=true;setBusy(true);setError('');setReviewedRepair(null);setReviewed(null);
    try{
      const result=await commands.npc({operation:'set-auto-repair',actorId:current,enabled},{expectedRevision:revision});
      if(token===generation.current){setStatus(result.value);setRevision(result.revision);setAutoRepair(enabled);}
    }catch(cause){if(token===generation.current)setError(message(cause));}
    finally{if(token===generation.current){lock.current=false;setBusy(false);}}
  };
  if(!commands?.npc)return null;
  return <details className="code-world-navigation" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>NPC 自主行为</summary>
    <p className="affordance-note">真实导航、视线和有限记忆；手动动作优先。多目标观察只记录实际看到的目标。</p>
    <label>角色<select aria-label="NPC 角色" value={current} disabled={busy} onChange={e=>{setActor(e.target.value);setReviewed(null);setReviewedRepair(null);setAutoRepair(false);}}>{actors.map(a=><option key={a.id} value={a.id}>{a.id}</option>)}</select></label>
    {!current?<small>当前世界没有可导航角色。</small>:<>
      <p role="status">{row?(outcomes[row.outcome]??row.outcome)+(row.inFlight?' · 执行中':''):'尚未配置策略'}{row?.memory?' · 记忆 '+row.memory.ageTicks+' tick':''}</p>
      {row?<p aria-label="NPC 当前调度层">当前调度层：{tierNames[row.effectiveTier]??row.effectiveTier}</p>:null}
      {row?.teamAssignment?<p className="affordance-note">协作执行中：{row.teamAssignment.leaderId} / {row.teamAssignment.taskId}。直接应用或移除策略会退出当前协作。</p>:null}
      {row?.team?<div aria-label="NPC 团队任务进度">
        <strong>{missionStates[row.team.status]} · {row.team.tasks.filter(t=>t.status==='completed').length}/{row.team.tasks.length}</strong>
        <ul>{row.team.tasks.map(t=><li key={t.id}>{t.id} · {missionStates[t.status]??t.status}{t.assignment?' · '+t.assignment.actorId:''}{t.mission?' · '+t.mission.goals.filter(g=>g.status==='completed').length+'/'+t.mission.goals.length:''}{t.attempts.length?' · 已转派 '+t.attempts.length+' 次':''}{t.failure?' · '+t.failure:''}{t.resourceWait?' · '+waitText(t.resourceWait):''}{t.mission?.goals.filter(g=>g.resourceWait).map(g=><small key={g.id}> · {g.id} {waitText(g.resourceWait!)}</small>)}{t.mission?.goals.filter(g=>g.evidence?.kind==='pickup'&&g.evidence.sourceSupport).map(g=><small key={g.id}> · {g.id} 交接来源已验证</small>)}</li>)}</ul>
      </div>:null}
      {row?.mission?<div aria-label="NPC 任务规划进度">
        <strong>{missionStates[row.mission.status]} · {row.mission.goals.filter(g=>g.status==='completed').length}/{row.mission.goals.length}</strong>
        <ul>{row.mission.goals.map(g=><li key={g.id}>{g.id} · {missionStates[g.status]??g.status}{g.failedAttempts?' · 失败 '+g.failedAttempts+' 次':''}{g.evidence?' · 已验证 '+(g.evidence.kind==='actuate'?g.evidence.partName+' / '+g.evidence.action+' · '+g.evidence.coordinate.toFixed(3)+' → '+g.evidence.target.toFixed(3):g.evidence.kind==='pickup'?g.evidence.targetId+' · 锚点误差 '+g.evidence.carry.anchorError.toFixed(3)+' m':g.evidence.kind==='place'?g.evidence.objectId+' → '+g.evidence.targetId+' / '+g.evidence.surfaceId+' · 接触已验证':g.evidence.position.map(v=>v.toFixed(2)).join(', ')+(g.evidence.kind==='visit'&&g.evidence.carry?' · 携带 '+g.evidence.carry.objectId:'')):''}{g.lastFailure&&!g.evidence?' · '+g.lastFailure:''}{g.resourceWait?' · '+waitText(g.resourceWait):''}{g.evidence?.kind==='pickup'&&g.evidence.sourceSupport?' · 交接来源 '+g.evidence.sourceSupport.targetId+' / '+g.evidence.sourceSupport.surfaceId+' · 接触已验证':''}</li>)}</ul>
      </div>:null}
      {row?.config.goal.kind==='survey'?<div aria-label="多目标观察记忆">
        <small>下一个目标：{row.config.goal.targetIds[row.cursor]} · 已记忆 {row.memories?.length??0}/{row.config.goal.targetIds.length}</small>
        <ul>{(row.memories??[]).map(item=><li key={item.targetId}>{item.targetId} · 最后可见位置 {item.position.map(v=>v.toFixed(2)).join(', ')} · {Math.floor(item.ageTicks/60)} 秒前（模拟时间）</li>)}</ul>
      </div>:null}
      {row&&!row.teamAssignment&&(row.config.goal.kind==='mission'||row.config.goal.kind==='team')?<div aria-label="NPC 自动恢复状态">
        <p>本地自主恢复：{row.config.autoRepair==='local'?'已启用':'未启用'}</p>
        <button type="button" disabled={busy||revision===null} onClick={()=>void toggleAutoRepair()}>{row.config.autoRepair==='local'?'关闭自动恢复':'启用自动恢复'}</button>
        <small>不重置已有目标或证据。仅安全导航/观察失败，最多三次，不调用外部模型。</small>
        {row.autoRecovery?<p>{row.autoRecovery.status==='review-required'?'需人工处理':'等待导航就绪'} · {row.autoRecovery.reason}</p>:null}
      </div>:null}
      {row?.repairHistory?.length?<div aria-label="NPC 恢复历史">
        <strong>已使用 {row.repairHistory.length}/3 次增量恢复</strong>
        <ul>{row.repairHistory.map(h=><li key={(h.taskId??'')+'/'+h.waypointId}>{h.taskId?h.taskId+' / ':''}{h.goalId} · {h.previous.lastFailure} · {h.waypointId} · {h.strategy==='local'?'本地自动恢复 · ':''}{h.reason}</li>)}</ul>
      </div>:null}
      {!row?.teamAssignment&&(row?.mission?.status==='failed'||row?.team?.status==='failed')?<div aria-label="NPC 失败恢复">
        <p>只对终止失败的安全导航/观察目标增加辅助到访点并重试。原目标、已完成证据和其他角色策略保持不变；最多三次。生成时将失败进度及候选路线目录发送给已配置模型。</p>
        <button type="button" disabled={busy||(row?.repairHistory?.length??0)>=3} onClick={()=>void planRepair()}>生成 AI 恢复建议</button>
        {planning?<button type="button" onClick={()=>planningController.current?.abort()}>取消恢复规划</button>:null}
        {reviewedRepair?<div aria-label="NPC AI 恢复草案">
          <strong>{reviewedRepair.proposal?'恢复预检通过 · 待确认':'需人工处理'}</strong>
          <p>{reviewedRepair.reason}</p>
          {reviewedRepair.proposal?<p>{reviewedRepair.proposal.workerId} · {reviewedRepair.proposal.taskId?reviewedRepair.proposal.taskId+' / ':''}{reviewedRepair.proposal.goalId} · {reviewedRepair.waypointId} [{reviewedRepair.proposal.position.join(', ')}]</p>:null}
          <button type="button" disabled={busy||!reviewedRepair.proposal||reviewedRepair.actorId!==current} onClick={()=>void applyRepair()}>应用 AI 恢复建议</button>
        </div>:null}
      </div>:null}
      <details className="code-world-navigation">
        <summary>AI 自主任务规划</summary>
        <label>自然语言目标<textarea aria-label="NPC 自然语言目标" rows={4} maxLength={6000} disabled={busy} value={prompt} onChange={e=>{setPrompt(e.target.value);setReviewed(null);}} placeholder="描述希望这些角色在当前世界中完成的目标"/></label>
        <small>本机 Agent Host 将当前有限实体、位置和能力目录发送至已配置模型。只生成草案，不自动操作世界。</small>
        <div className="code-project-action-buttons">
          <button type="button" disabled={busy||!prompt.trim()} onClick={()=>void plan()}>生成 AI 草案</button>
          {planning?<button type="button" onClick={()=>planningController.current?.abort()}>取消生成</button>:null}
        </div>
        {reviewed?<div aria-label="NPC AI 计划草案">
          <strong>{reviewed.config?'已通过能力预检 · 待确认':'需人工复核 · 不可直接应用'}</strong>
          {reviewed.replacesPolicy?<p>应用将替换当前角色策略或退出当前协作。</p>:null}
          {reviewed.draft.catalogTruncated?<p>实体能力目录已截断，模型未看到全部世界。</p>:null}
          <small>原文关联不是语义完整性证明；预检不保证实际路线可达或最终任务成功。</small>
          <ul>{reviewed.draft.requirements.map((r,i)=><li key={i}>{r.taskId?r.taskId+' / ':''}{r.goalId} · {r.quote}</li>)}</ul>
          {reviewed.draft.unresolved.length?<ul>{reviewed.draft.unresolved.map((r,i)=><li key={i}>未解决：{r.quote} · {r.reason}</li>)}</ul>:null}
          <label>结构化计划<textarea aria-label="NPC AI 计划 JSON" rows={10} readOnly value={JSON.stringify(reviewed.draft.goal,null,2)}/></label>
          <button type="button" disabled={busy||!reviewed.config||reviewed.actorId!==current} onClick={()=>void applyPlan()}>应用 AI 草案</button>
        </div>:null}
      </details>
      <NpcReplayPanel commands={commands}/>
      <div className="code-project-action-buttons"><button type="button" disabled={busy} onClick={()=>void read()}>刷新状态</button><button type="button" disabled={!row||busy} onClick={load}>载入现有策略</button></div>
      <label>策略<select value={kind} disabled={busy} onChange={e=>{const next=e.target.value as typeof kind;setKind(next);if(next==='team'&&scheduleMode==='distance')setScheduleMode('default');if(next!=='survey')setConfig(c=>({...c,memoryTicks:Math.min(c.memoryTicks,3600)}));}}><option value="watch">观察</option><option value="follow">跟随</option><option value="patrol">巡逻</option><option value="survey">多目标观察</option><option value="mission">自主任务规划</option><option value="team">多角色协作</option></select></label>
      {kind==='patrol'?<label>巡逻坐标（每行 X, Y, Z）<textarea rows={3} value={points} onChange={e=>setPoints(e.target.value)}/></label>:kind==='survey'?<>
        <label>目标实体（每行一个 ID）<textarea aria-label="NPC 多目标实体" rows={4} value={surveyTargets} onChange={e=>setSurveyTargets(e.target.value)}/></label>
        <button type="button" disabled={!selectedId||selectedId===current||busy} onClick={()=>setSurveyTargets(value=>[...new Set([...value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean),selectedId!])].join('\n'))}>添加当前选中实体</button>
      </>:kind==='mission'?<>
        <label>任务目标图（JSON）<textarea aria-label="NPC 任务目标图" rows={9} spellCheck={false} value={missionGoals} onChange={e=>setMissionGoals(e.target.value)}/></label>
        <small>最多 16 个目标。visit: destinations（等价位置）与 tolerance；observe: targetId 与 maxAttempts；actuate: targetId、action、可选 partName 与 maxAttempts；pickup: targetId；visit 可声明 carrying；place: objectId、targetId（支撑物）、可选 surfaceId。dependsOn 引用先决目标 ID。每次完成由实际位置或物理视线验证，重新应用会重置任务进度。</small>
      </>:kind==='team'?<>
        <label>团队任务图（JSON）<textarea aria-label="NPC 团队任务图" rows={12} spellCheck={false} value={teamTasks} onChange={e=>setTeamTasks(e.target.value)}/></label>
        <small>每项含 id、candidates（按优先顺序）、dependsOn 与 mission。当前角色只负责协调；子任务由候选角色执行。接力交接需指定 handoffFrom 与接收目标 fromSupport，前一任务必须真实放稳同一载荷。重新应用会重置团队进度。</small>
      </>:<><label>目标实体<input value={target} onChange={e=>setTarget(e.target.value)}/></label><button type="button" disabled={!selectedId||selectedId===current||busy} onClick={()=>setTarget(selectedId??'')}>使用当前选中实体</button></>}
      {kind==='patrol'?<label>停留时间 (tick)<input type="number" min={0} max={3600} value={dwell} onChange={e=>setDwell(Number(e.target.value))}/></label>:null}
      <label>调度模式<select aria-label="NPC 调度模式" value={scheduleMode} disabled={busy} onChange={e=>setScheduleMode(e.target.value as typeof scheduleMode)}>
        <option value="default">默认公平</option><option value="priority">固定优先级</option><option value="distance" disabled={kind==='team'}>距离分级</option>
      </select></label>
      {scheduleMode==='priority'?<label>角色优先级<select aria-label="NPC 角色优先级" value={tier} disabled={busy} onChange={e=>setTier(e.target.value as Tier)}>
        <option value="foreground">重点</option><option value="normal">常规</option><option value="background">后台</option>
      </select></label>:null}
      {scheduleMode==='distance'?<>
        <label>焦点实体<input aria-label="NPC 调度焦点" value={focusId} disabled={busy} onChange={e=>setFocusId(e.target.value)}/></label>
        <button type="button" disabled={!selectedId||selectedId===current||busy} onClick={()=>setFocusId(selectedId??'')}>使用选中实体作为焦点</button>
        <label>近距离 (m)<input aria-label="NPC 近距离" type="number" min={0} max={10000} step={.5} value={nearDistance} onChange={e=>setNearDistance(Number(e.target.value))}/></label>
        <label>远距离 (m)<input aria-label="NPC 远距离" type="number" min={.5} max={10000} step={.5} value={farDistance} onChange={e=>setFarDistance(Number(e.target.value))}/></label>
      </>:null}
      <small>分级只分配决策机会，不改变物理步进和感知证据。空闲配额自动借用。</small>
      <label>决策间隔 (tick)<input type="number" min={6} max={600} value={config.intervalTicks} onChange={e=>setConfig(c=>({...c,intervalTicks:Number(e.target.value)}))}/></label>
      <label>移动速度 (m/s)<input type="number" min={.1} max={4} step={.1} value={config.speed} onChange={e=>setConfig(c=>({...c,speed:Number(e.target.value)}))}/></label>
      {kind==='follow'?<label>跟随距离 (m)<input type="number" min={1} max={10} step={.5} value={distance} onChange={e=>setDistance(Number(e.target.value))}/></label>:null}
      {kind!=='patrol'?<>{([['radius','感知距离 (m)',.25,50],['horizontalFov','水平视角 (°)',1,360],['verticalFov','垂直视角 (°)',1,180],['memoryTicks','记忆 (tick)',1,kind==='survey'?MAX_SURVEY_MEMORY_TICKS:3600]] as const).filter(([key])=>(kind!=='mission'&&kind!=='team')||key!=='memoryTicks').map(([key,label,min,max])=><label key={key}>{label}<input type="number" min={min} max={max} value={config[key]} onChange={e=>setConfig(c=>({...c,[key]:Number(e.target.value)}))}/></label>)}</>:null}
      {(kind==="mission"||kind==="team")?<label>允许本地自动恢复<input type="checkbox" checked={autoRepair} onChange={e=>setAutoRepair(e.target.checked)}/></label>:null}
      <label>启用<input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/></label>
      <div className="code-project-action-buttons"><button type="button" disabled={busy||revision===null} onClick={()=>void run('set')}>应用策略</button><button type="button" disabled={busy||!row||revision===null} onClick={()=>void run('remove')}>移除策略</button></div>
    </>}
    {error?<p className="affordance-reason" role="alert">{error}</p>:null}
  </details>;
}
