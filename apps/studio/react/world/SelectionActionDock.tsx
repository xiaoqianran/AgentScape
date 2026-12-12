import { useEffect, useMemo, useRef, useState } from 'react';
import { useStudioStore } from '../state/studioStore';
import { useActionOperation } from '../inspect/useActionOperation';
import { LABELS } from '../inspect/ActionPresentation';
import type { EditorCommandsLike, InspectorProjectionLike, InspectorAffordanceAction, InspectorAffordances } from '../inspect/InspectorTypes';
import { guardAsync } from '../shared/guardAsync';
import { StudioIcon } from '../shared/StudioIcon';
import './SelectionActionDock.css';
const QUICK=new Set(['pickup','open','close','turn_on','turn_off','pull_out','return']);
type Props={controls?:any;projection:InspectorProjectionLike;commands:EditorCommandsLike;log:(text:string,kind?:string)=>void;openInspect:()=>void};
function Actions({id,actor,affordances,commands,openInspect}:{id:string;actor:string|null;affordances:InspectorAffordances|null;commands:EditorCommandsLike;openInspect:()=>void}) {
  const {running,feedback,error}=useActionOperation(commands,actor,id);
  const actions=(affordances?.actions || []).filter(action=>action.execution==='interaction' || action.execution==='world-action');
  const primary=actions.find(action=>QUICK.has(action.action) && (action.available || action.canApproach));
  const [open,setOpen]=useState(false);
  const root=useRef<HTMLDivElement>(null);const trigger=useRef<HTMLButtonElement>(null);const menu=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!open)return;
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const close=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();setOpen(false);trigger.current?.focus();}};
    document.addEventListener('pointerdown',close,true);document.addEventListener('keydown',key,true);
    return ()=>{document.removeEventListener('pointerdown',close,true);document.removeEventListener('keydown',key,true);};
  },[open]);
  const execute=(action:InspectorAffordanceAction)=>{
    if(!actor || running || !commands.executeAffordance)return;
    guardAsync('执行动作', () => commands.executeAffordance?.({actor,target:id,action:action.action,...(action.partName?{partName:action.partName}:{})}));
  };
  return <div className="quick-actions" ref={root} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setOpen(false);}}>
    {primary ? <button type="button" disabled={running || !actor} onClick={()=>execute(primary)}>{running?'执行中…':LABELS[primary.action] || primary.action}</button> : null}
    <button type="button" ref={trigger} aria-label="更多动作" aria-expanded={open} onClick={()=>setOpen(!open)}>···</button>
    {open ? <div ref={menu} className="selection-action-menu" aria-label="可用动作">
      {actions.filter(action=>QUICK.has(action.action)).map(action=><button key={action.action+':'+(action.partName || '')} type="button" disabled={running || !actor || (!action.available && !action.canApproach)} onClick={()=>execute(action)}>{LABELS[action.action] || action.action}{action.partName?' · '+action.partName:''}</button>)}
      <button type="button" onClick={()=>{setOpen(false);openInspect();}}>更多动作与参数</button>
    </div> : null}
    {error ? <span role="alert">{error}</span> : feedback ? <span role="status">{feedback}</span> : null}
  </div>;
}
function LegacyAction({id,label,commands}:{id:string;label:string;commands:EditorCommandsLike}) {
  const {running,error,feedback}=useActionOperation(commands,null,id);
  return <div className="quick-actions"><button type="button" disabled={running} onClick={()=>guardAsync('执行旧动作', () => commands.executeLegacy?.(id))}>{running?'执行中…':label}</button>{error?<span role="alert">{error}</span>:feedback?<span role="status">{feedback}</span>:null}</div>;
}
export function SelectionActionDock({ controls, projection, commands, log, openInspect }:Props) {
  const selection=useStudioStore(state=>state.editor.selection);
  const openView=useStudioStore(state=>state.openView);
  const revision=useStudioStore(state=>state.editor.revision);
  const model=useMemo(
    ()=>selection ? (projection.projectActions ? projection.projectActions(selection) : projection.project(selection)) : null,
    [projection,selection,revision]
  );
  if (!selection || !model) return null;
  if(model.kind==='missing') return null;
  const blocked=Boolean(selection.locked||selection.hidden);
  const organize=controls && selection.source==='runtime'?<>
    {selection.ids && <button type="button" onClick={()=>controls.organize(selection.grouped?'ungroup':'group')}>{selection.grouped?'解组':'编组'}</button>}
    <button type="button" onClick={()=>controls.organize(selection.locked?'unlock':'lock')}>{selection.locked?'解锁':'锁定'}</button>
    <button type="button" onClick={()=>controls.organize(selection.hidden?'show':'hide')}>{selection.hidden?'显示':'隐藏'}</button>
    {selection.freezable && <button type="button" title="仅影响选中对象中未被持有的动态刚体，解冻后从静止开始"
      onClick={()=>controls.organize(selection.frozen?'thaw':'freeze')}>{selection.frozen?'解除冻结':'冻结物理'}</button>}
    {!blocked && <label className="scene-snap">吸附
      <select aria-label="移动网格吸附" title="移动手柄的网格间距" defaultValue={controls.snapshot().snap}
        onChange={e=>controls.setSnap(Number(e.target.value))}>
        {[0,.01,.05,.1,.25,.5,1].map(step=><option key={step} value={step}>{step||'关闭'}</option>)}
      </select>
    </label>}
  </>:null;
  const focus=controls && !selection.hidden && selection.source==='runtime' ?
    <button type="button" title="聚焦选中对象 (F)" onClick={()=>controls.focusSelection()}>聚焦</button>:null;
  if(selection.ids && controls)return <section className="selection-action-dock" aria-label="批量操作">
    <div className="selection-identity"><div><small>已选 {selection.ids.length} 个</small><strong title={selection.id}>基准 · {selection.id}</strong></div></div>
    {focus}{organize}
    {!blocked && <>{['x','y','z'].map(axis=><button key={axis} type="button" title={'以 '+selection.id+' 的坐标对齐'}
      onClick={()=>guardAsync('对齐对象',()=>controls.alignSelection(axis))}>对齐 {axis.toUpperCase()}</button>)}
    <button type="button" onClick={()=>guardAsync('批量复制',()=>controls.duplicate())}>批量复制</button>
    <button type="button" className="danger" onClick={()=>guardAsync('批量删除',()=>controls.deleteSelected())}>批量删除</button></>}
    <button type="button" onClick={()=>controls.clearSelection()}>取消选择</button>
  </section>;
  const actor='actor' in model ? model.actor ?? null : null;
  return <section className="selection-action-dock" aria-label="选中对象操作">
    <div className="selection-identity"><StudioIcon name="cube" size={18}/><div><small aria-live="polite">{selection.source==='runtime'?'场景对象':selection.source==='authoring'?'创作节点':'环境对象'} · 已选中</small><strong title={selection.id}>{model.title || selection.id}</strong></div></div>
    {'affordances' in model && model.affordances ? <Actions key={selection.source+selection.id+actor} id={selection.id} actor={actor} affordances={model.affordances} commands={commands} openInspect={openInspect} /> : null}
    {'type' in model && model.type==='agent' && commands.selectActor ? <button type="button" onClick={()=>{try{commands.selectActor?.(selection.id);}catch(error){log(String(error),'error');}}}>设为执行 Agent</button> : null}
    {'legacyAction' in model && model.legacyAction ? <LegacyAction id={selection.id} label={model.legacyAction} commands={commands} /> : null}
    <button className="selection-agent-action" type="button" onClick={()=>openView('world-task')}><StudioIcon name="create" size={16}/>让 Agent 操作</button>
    {focus}{organize}
    <button type="button" onClick={openInspect}><StudioIcon name="settings" size={16}/>属性</button>
  </section>;
}
