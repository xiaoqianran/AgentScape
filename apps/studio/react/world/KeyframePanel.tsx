import {useEffect,useRef,useState} from 'react';

const MAX_BYTES=256*1024;
type Status={tracks:any[];playhead:number;duration:number;playing:boolean;tickRate:number;environment:{weather:string;daylight:number};environmentRendered:boolean;lastError:string|null};
const message=(cause:unknown)=>cause instanceof Error?cause.message:String(cause);
export function KeyframePanel({commands,selectedId,disabled=false}:{commands:any;selectedId?:string|null;disabled?:boolean}){
  const [open,setOpen]=useState(false);
  const [status,setStatus]=useState<Status|null>(null);
  const [draft,setDraft]=useState('[]');
  const [revision,setRevision]=useState<number|null>(null);
  const [seek,setSeek]=useState<number|null>(null);
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState('');
  const [error,setError]=useState('');
  const token=useRef(0),lock=useRef(false);
  const refresh=async(load=false)=>{
    const owner=token.current;
    try{
      const result=await commands.keyframes({operation:'status'});
      if(owner!==token.current)return;
      setStatus(result.value);
      if(load){setDraft(JSON.stringify(result.value.tracks,null,2));setRevision(result.revision);setSeek(null);}
    }catch(cause){if(owner===token.current)setError(message(cause));}
  };
  useEffect(()=>{
    token.current++;lock.current=false;setBusy(false);setStatus(null);setRevision(null);setError('');setFeedback('');
    if(!open||!commands?.keyframes)return;
    void refresh(true);
    const stop=commands.subscribeKeyframes?.(()=>void refresh());
    return ()=>{token.current++;stop?.();};
  },[commands,open]);
  useEffect(()=>{
    if(!open||!status?.playing)return;
    const interval=setInterval(()=>void refresh(),200);
    return ()=>clearInterval(interval);
  },[commands,open,status?.playing]);
  if(!commands?.keyframes)return null;
  const parseDraft=()=>{
    if(new Blob([draft]).size>MAX_BYTES)throw new Error('轨道 JSON 超过 256 KiB');
    const parsed=JSON.parse(draft);
    if(!Array.isArray(parsed))throw new Error('轨道必须为数组');
    return parsed;
  };
  const editDraft=(update:(tracks:any[])=>any[])=>{
    try{setDraft(JSON.stringify(update(parseDraft()),null,2));setError('');}
    catch(cause){setError(message(cause));}
  };
  const run=async(request:any)=>{
    if(disabled||lock.current)return;
    const owner=token.current;lock.current=true;setBusy(true);setError('');setFeedback('');
    try{
      if(request.operation==='replace'&&revision===null)throw new Error('先读取当前轨道');
      const result=await commands.keyframes(request,request.operation==='replace'?{expectedRevision:revision}:{});
      if(owner!==token.current)return;
      setStatus(result.value);setSeek(null);
      if(request.operation==='replace'){setDraft(JSON.stringify(result.value.tracks,null,2));setRevision(result.revision);}
      setFeedback(request.operation==='replace'?'已提交轨道 · 可撤销':'时间轴已更新');
    }catch(cause){if(owner===token.current)setError(message(cause));}
    finally{if(owner===token.current){setBusy(false);lock.current=false;}}
  };
  const apply=()=>{try{void run({operation:'replace',tracks:parseDraft()});}catch(cause){setError(message(cause));}};
  const duration=status?.duration||0,rate=status?.tickRate||60,position=seek??status?.playhead??0;
  const controlsDisabled=disabled||busy||!status;
  return <details className="code-world-navigation" aria-label="关键帧时间轴" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>关键帧时间轴</summary>
    {open?<div>
      <p>{status?.playing?'播放中':'已暂停'} · {(position/rate).toFixed(2)} / {(duration/rate).toFixed(2)} s · {rate} Hz</p>
      <input aria-label="时间轴播放头" type="range" min={0} max={duration||1} step={1} value={Math.min(position,duration)} disabled={controlsDisabled||!duration} onChange={event=>setSeek(Number(event.target.value))}/>
      <div className="code-project-action-buttons">
        <button type="button" disabled={controlsDisabled||!duration||status?.playing||status?.playhead===duration} onClick={()=>void run({operation:'play'})}>播放</button>
        <button type="button" disabled={controlsDisabled||!status?.playing} onClick={()=>void run({operation:'pause'})}>暂停</button>
        <button type="button" disabled={controlsDisabled||!duration} onClick={()=>void run({operation:'seek',tick:Math.min(position,duration)})}>跳转</button>
        <button type="button" disabled={controlsDisabled||!duration} onClick={()=>void run({operation:'seek',tick:0})}>回到起点</button>
      </div>
      {status?<p>当前天气：{status.environment.weather} · 日光 {(status.environment.daylight*100).toFixed(0)}%{status.environmentRendered?'':' · 当前环境无渲染适配'}</p>:null}
      <div aria-label="轨道预览">{status?.tracks.map(track=><div key={track.id} style={{margin:'4px 0'}}>
        <small>{track.id} · {track.kind==='environment'?'环境':track.targetId}</small>
        <div style={{position:'relative',height:12,background:'var(--surface-2, rgba(128,128,128,.15))',borderRadius:3}}>
          {track.keyframes.map((frame:any)=><span key={frame.tick} title={'第 '+frame.tick+' 帧'} style={{position:'absolute',left:(duration?frame.tick/duration*100:0)+'%',top:3,width:6,height:6,background:'currentColor',transform:'translateX(-50%) rotate(45deg)'}}/>)}
          <span style={{position:'absolute',left:(duration?position/duration*100:0)+'%',height:'100%',borderLeft:'1px solid currentColor'}}/>
        </div>
      </div>)}</div>
      <div className="code-project-action-buttons">
        <button type="button" disabled={controlsDisabled} onClick={()=>void refresh(true)}>读取当前轨道</button>
        <button type="button" disabled={controlsDisabled} onClick={()=>editDraft(tracks=>[...tracks.filter(t=>t.kind!=='environment'),{id:'environment',kind:'environment',interpolation:'smooth',keyframes:[{tick:0,value:{weather:'clear',daylight:1}},{tick:300,value:{weather:'fog',daylight:.4}},{tick:600,value:{weather:'clear',daylight:1}}]}])}>加入天气示例</button>
        <button type="button" disabled={controlsDisabled||!selectedId} onClick={()=>editDraft(tracks=>{
          const pose=commands.keyframePose(selectedId);if(!pose)throw new Error('请选择受管视觉对象');
          const target=selectedId!;
          const trackId='visual_'+target.slice(0,57);
          return [...tracks.filter(t=>t.kind!=='visualTransform'||t.targetId!==target),{id:trackId,kind:'visualTransform',targetId:target,interpolation:'smooth',keyframes:[{tick:0,value:pose},{tick:300,value:{...pose,position:[pose.position[0]+2,pose.position[1],pose.position[2]]}}]}];
        })}>加入选中对象轨道</button>
      </div>
      <label>轨道 JSON<textarea aria-label="关键帧轨道 JSON" rows={6} value={draft} disabled={disabled||busy} onChange={event=>setDraft(event.target.value)}/></label>
      <button type="button" disabled={controlsDisabled||revision===null} onClick={apply}>应用轨道</button>
      <small>最多 32 条轨道、1024 个关键帧。跳转只采样环境和无物理的视觉对象，不倒放物理模拟；应用轨道会从第 0 帧开始。</small>
      {feedback?<p className="affordance-feedback" role="status">{feedback}</p>:null}
      {error||status?.lastError?<p className="affordance-reason" role="alert">{error||status?.lastError}</p>:null}
    </div>:null}
  </details>;
}
