import {useEffect,useRef,useState,useMemo} from 'react';
import {diffNpcReplay,replayNpcAt,verifyNpcReplay} from '../../../../modules/world/runtime/NpcReplayJournal.js';

type Event={seq:number;tick:number;changes:Array<{actorId:string;after:unknown}>};
type Archive={schema:string;schemaVersion:number;status:string;checkpoint:{seq:number;tick:number};events:Event[];lastSeq:number;dropped:number};
type Projection={actorId:string;state:unknown};
type Change={actorId:string;kind:string;before:Projection|null;after:Projection|null};
const labels:Record<string,string>={recording:'记录中',stopped:'已停止','world-boundary':'世界边界已停止',capacity:'容量上限已停止','capture-error':'记录错误已停止'};
const actionLabels:Record<string,string>={added:'新增',removed:'移除',changed:'变化'};
export function NpcReplayPanel({commands}:{commands:any}){
  const [archive,setArchive]=useState<Archive|null>(null),[from,setFrom]=useState(0),[to,setTo]=useState(0);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const generation=useRef(0),lock=useRef(false);
  useEffect(()=>{generation.current++;lock.current=false;setBusy(false);setArchive(null);setError('');return()=>{generation.current++;};},[commands]);
  const invoke=async(action:'start'|'stop'|'read')=>{
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');const token=generation.current;
    try{
      const response=await commands.npc({operation:'replay',action});
      if(token!==generation.current)return;
      const next=response.value as Archive|null;
      if(next&&!verifyNpcReplay(next).ok)throw new Error('回放完整性校验失败');
      setArchive(next);setFrom(next?.checkpoint.seq??0);setTo(next?.lastSeq??0);
    }catch(cause){if(token===generation.current)setError(cause instanceof Error?cause.message:String(cause));}
    finally{if(token===generation.current){lock.current=false;setBusy(false);}}
  };
  const selection=useMemo(()=>{
    if(!archive)return null;
    try{return {frame:replayNpcAt(archive,to),changes:diffNpcReplay(archive,from,to) as Change[]};}
    catch{return null;}
  },[archive,from,to]);
  const positions=archive?[{seq:archive.checkpoint.seq,tick:archive.checkpoint.tick,changes:[]},...archive.events]:[];
  const exportArchive=()=>{
    if(!archive)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(archive,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='agentscape-npc-replay.json';a.click();URL.revokeObjectURL(url);
  };
  return <details className="code-world-navigation">
    <summary>世界任务事件回放</summary>
    <small>显式记录 NPC/团队任务的状态变化和物理完成证据。不会回滚或重演物理；恢复世界时结束本次记录。最多保留 256 个事件。</small>
    <div className="code-project-action-buttons">
      <button type="button" disabled={busy||archive?.status==='recording'} onClick={()=>void invoke('start')}>开始事件记录</button>
      <button type="button" disabled={busy} onClick={()=>void invoke('stop')}>停止事件记录</button>
      <button type="button" disabled={busy} onClick={()=>void invoke('read')}>读取事件记录</button>
      <button type="button" disabled={!archive||busy} onClick={exportArchive}>导出回放 JSON</button>
    </div>
    {error?<p role="alert">{error}</p>:null}
    {archive?<div aria-label="NPC 事件回放状态">
      <p>{labels[archive.status]??archive.status} · {archive.events.length} 个保留事件 · 已折叠 {archive.dropped} · 完整性通过</p>
      <label>起始事件<select aria-label="NPC 回放起始事件" value={from} onChange={e=>setFrom(Number(e.target.value))}>
        {positions.map(e=><option key={e.seq} value={e.seq}>#{e.seq} · tick {e.tick} · {e.changes.map(c=>c.actorId).join(', ')||'检查点'}</option>)}
      </select></label>
      <label>目标事件<select aria-label="NPC 回放目标事件" value={to} onChange={e=>setTo(Number(e.target.value))}>
        {positions.map(e=><option key={e.seq} value={e.seq}>#{e.seq} · tick {e.tick} · {e.changes.map(c=>c.actorId).join(', ')||'检查点'}</option>)}
      </select></label>
      {selection?<><p>历史 tick {selection.frame.tick} · {selection.frame.actors.length} 个策略 · {selection.changes.length} 个角色状态变化</p>
        <ul>{selection.changes.map(c=><li key={c.actorId}>{c.actorId} · {actionLabels[c.kind]}</li>)}</ul>
        <label>历史任务状态<textarea aria-label="NPC 历史任务状态" rows={8} readOnly value={JSON.stringify(selection.frame.actors,null,2)}/></label>
        <label>状态差异<textarea aria-label="NPC 回放状态差异" rows={6} readOnly value={JSON.stringify(selection.changes,null,2)}/></label></>:null}
    </div>:null}
  </details>;
}
