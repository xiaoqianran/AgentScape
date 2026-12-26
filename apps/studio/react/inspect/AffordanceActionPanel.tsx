import { interactionChoices, actionLabel, choiceKey as key, choiceLabel, blockedReason, declaredFields, editorKind, interactionRequest } from './InteractionChoices';
import { initialActionFieldValues } from '../world/ProjectActionArguments.js';
import { useStudioStore } from '../state/studioStore';
import { useActionOperation } from './useActionOperation';
import { useEffect, useRef, useState } from 'react';
import { guardAsync } from '../shared/guardAsync';
import type { ActionCommandsLike, InspectorAffordances } from './InspectorTypes';

export function AffordanceActionPanel({targetId,actor,affordances,commands,log,disabled=false}:{
  targetId:string;
  actor:string|null;
  affordances:InspectorAffordances|null;
  commands:ActionCommandsLike;
  log:(message:string,kind?:string)=>void;
  disabled?:boolean;
}) {
  const [chosen,setChosen]=useState('');
  const choiceRef=useRef<HTMLSelectElement>(null);
  const focus=useStudioStore(state=>state.actionFocus);
  const setFocus=useStudioStore(state=>state.setActionFocus);
  const [values,setValues]=useState<Record<string,string>>({});
  const [json,setJson]=useState('{}');
  const [direction,setDirection]=useState('x+');
  const [distance,setDistance]=useState('0.3');
  const [angle,setAngle]=useState('0.3');
  const [jointTarget,setJointTarget]=useState('0.3');
  const [surfaceId,setSurfaceId]=useState('');
  const [text,setText]=useState('');
  const {running,feedback,error:operationError}=useActionOperation(commands,actor,targetId);
  const [error,setError]=useState('');
  const actions=interactionChoices(affordances);
  const selected=actions.find(item=>key(item)===chosen) || actions.find(item=>item.available===true) || actions[0];
  const selectedKey=selected ? key(selected) : '';

  const kind=selected?editorKind(selected):'none';
  const fields=selected&&kind==='declared'?declaredFields(selected):null;
  useEffect(()=>{setChosen('');setError('');},[targetId,actor]);
  useEffect(()=>{
    if(!focus)return;
    if(focus.target===targetId && focus.actor===actor && actions.some(item=>key(item)===focus.key)){
      setChosen(focus.key);setError('');choiceRef.current?.focus();
    }
    setFocus(null);
  },[focus,targetId,actor,setFocus]);
  useEffect(()=>{
    const limits=selected?.parameters?.target?.limits;
    if(Array.isArray(limits)&&limits.length===2&&limits.every(Number.isFinite))
      setJointTarget(String(Number(((limits[0]+limits[1])/2).toFixed(4))));
    setSurfaceId(selected?.parameters?.surfaceId?.enum?.[0]||'');
    setValues(initialActionFieldValues(fields||[]));setJson('{}');
  },[targetId,selectedKey]);

  const execute=()=>{
    if(!selected || !actor || !affordances || (!selected.available && !selected.canApproach) || !commands.executeAffordance || running || disabled)return;
    setError('');
    try {
      const request=interactionRequest(affordances,selected,actor,targetId,{direction,distance,angle,jointTarget,surfaceId,text,values,json});
      guardAsync('执行交互', () => commands.executeAffordance?.(request));
    } catch(cause) {
      const message=cause instanceof Error ? cause.message : String(cause);
      setError(message);log('交互失败：'+message,'error');
    }
  };

  return <div id="actions" className="affordance-panel" data-affordance-source={affordances?.source || 'unknown'}>
    {commands.listActors && commands.selectActor ? <><label htmlFor="affordance-actor">执行 Agent</label>
      <select id="affordance-actor" value={actor || ''} disabled={running || disabled} onChange={event=>{try{commands.selectActor?.(event.target.value);setError('');}catch(cause){setError(cause instanceof Error?cause.message:String(cause));}}}>
        <option value="" disabled>请选择 Agent</option>
        {commands.listActors().agents.map(agent=><option key={agent.id} value={agent.id}>{agent.id}</option>)}
      </select></> : null}
    {actions.length ? <>
      <p className="affordance-note">执行者：{actor || '请选择 Agent'} · 数据来自实时 Scene Affordance；编辑器拖动不等于物理交互。</p>
      <label htmlFor="affordance-choice">交互动作</label>
      <select ref={choiceRef} id="affordance-choice" value={selectedKey} disabled={running || disabled} onChange={event=>{setChosen(event.target.value);setError('');}}>
        {actions.map(item=><option key={key(item)} value={key(item)}>
          {choiceLabel(item)}{item.available===true ? '' : item.canApproach?' · 自动接近':' · 不可用'}
        </option>)}
      </select>
      {selected?.available!==true ? <p className="affordance-reason" role="note">
        {selected ? blockedReason(selected) : '当前不可执行'}
      </p> : null}
      {kind==='direction' ? <div className="affordance-inputs">
        <label htmlFor="affordance-direction">方向</label>
        <select id="affordance-direction" value={direction} disabled={running || disabled} onChange={event=>setDirection(event.target.value)}>
          <option value="x+">X 正方向</option><option value="x-">X 负方向</option>
          <option value="z+">Z 正方向</option><option value="z-">Z 负方向</option>
        </select>
        <label htmlFor="affordance-distance">距离（米）</label>
        <input id="affordance-distance" type="number" min="0.01" max="5" step="0.05" value={distance} disabled={running || disabled} onChange={event=>setDistance(event.target.value)} />
      </div> : null}
      {kind==='angle' ? <div className="affordance-inputs">
        <label htmlFor="affordance-angle">绕垂直轴旋转（弧度）</label>
        <input id="affordance-angle" type="number" min={-Math.PI} max={Math.PI} step="0.05" value={angle} disabled={running || disabled} onChange={event=>setAngle(event.target.value)} />
      </div> : null}
      {kind==='joint' && selected ? <div className="affordance-inputs">
        <label htmlFor="affordance-joint">关节目标（{selected.action==='slide' ? '米' : '弧度'}）</label>
        <input id="affordance-joint" type="number" min={selected.parameters.target?.limits?.[0]} max={selected.parameters.target?.limits?.[1]}
          step="0.05" value={jointTarget} disabled={running || disabled} onChange={event=>setJointTarget(event.target.value)} />
      </div> : null}
      {kind==='surface' && selected?.parameters.surfaceId?.enum?.length ? <div className="affordance-inputs">
        <label htmlFor="affordance-surface">支撑面</label>
        <select id="affordance-surface" value={surfaceId || selected.parameters.surfaceId.enum[0]} disabled={running || disabled} onChange={event=>setSurfaceId(event.target.value)}>
          {selected.parameters.surfaceId.enum.map(id=><option key={id} value={id}>{id}</option>)}
        </select>
      </div> : null}
      {kind==='text' && selected ? <div className="affordance-inputs">
        <label htmlFor="affordance-text">文字</label>
        <input id="affordance-text" value={text} maxLength={selected.parameters.text?.maxLength || 100} disabled={running || disabled} onChange={event=>setText(event.target.value)} />
      </div> : null}
      {kind==='declared' && <div className="affordance-inputs">{fields ? fields.map(field=><label key={field.name}>
        {field.name}{field.required?' *':''}
        {field.values||field.type==='boolean'?<select aria-label={field.name} disabled={running||disabled} value={values[field.name]??''} onChange={e=>setValues({...values,[field.name]:e.target.value})}>
          <option value="">请选择</option>{(field.values||[true,false]).map((v:unknown)=><option key={String(v)} value={String(v)}>{String(v)}</option>)}
        </select>:<input aria-label={field.name} type={field.type==='string'?'text':'number'} step={field.type==='integer'?1:'any'} disabled={running||disabled}
          value={values[field.name]??''} onChange={e=>setValues({...values,[field.name]:e.target.value})}/>}
      </label>):<label>动作参数（JSON）<textarea value={json} disabled={running||disabled} onChange={e=>setJson(e.target.value)}/></label>}</div>}
      <button id="execute-affordance" type="button" disabled={running || disabled || !actor || (selected?.available!==true && !selected?.canApproach) || !commands.executeAffordance} onClick={()=>void execute()}>
        {running ? '执行与验证中…' : '执行 '+(selected?actionLabel(selected):'')}
      </button>
      {running&&commands.cancelAffordance?<button type="button" onClick={()=>{try{commands.cancelAffordance?.(targetId);}catch(cause){setError(String(cause));}}}>取消执行</button>:null}
    </> : <p className="muted-copy">当前对象没有已注册的具身交互或环境操作。可继续使用独立的编辑器变换功能。</p>}
    {error || operationError ? <p className="affordance-reason" role="alert">{error || operationError}</p> : null}
    {feedback ? <p className="affordance-feedback" role="status">{feedback}</p> : null}
  </div>;
}
