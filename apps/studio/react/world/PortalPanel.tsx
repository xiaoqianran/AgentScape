import {useEffect,useState} from 'react';
import {useActionOperation} from '../inspect/useActionOperation';
import {guardAsync} from '../shared/guardAsync';

type Point=[number,number,number];
type Portal={id:string;label:string;entry:Point;exit:Point;entryRadius:number};
const format=(point:Point)=>point.map(value=>Number(value.toFixed(2))).join(', ');

export function PortalPanel({commands,disabled=false}:{commands:any;disabled?:boolean}){
  const [selection,setSelection]=useState('');
  const [,refresh]=useState(0);
  useEffect(()=>commands?.subscribe?.(()=>refresh(value=>value+1)),[commands]);
  const portals:Portal[]=commands?.listPortals?.()||[];
  const actors=commands?.listActors?.()||{agents:[],selected:null};
  const actor:string|null=actors.selected;
  const selected=portals.find(portal=>portal.id===selection)||portals[0];
  const target=selected?'$portal:'+selected.id:'';
  const navigation=useActionOperation(commands,actor,actor||'');
  const operation=useActionOperation(commands,actor,target);
  const [error,setError]=useState('');
  useEffect(()=>{setSelection('');setError('');},[commands]);
  if(!selected)return null;
  const locked=disabled||navigation.running||operation.running;
  const selectActor=(id:string)=>{
    try{commands.selectActor(id);refresh(value=>value+1);setError('');}
    catch(cause){setError(cause instanceof Error?cause.message:String(cause));}
  };
  const position=actors.agents.find((agent:{id:string})=>agent.id===actor)?.position;
  const distance=Array.isArray(position)?Math.hypot(...selected.entry.map((value,i)=>value-position[i])):null;
  return <section className="code-world-navigation" aria-label="世界传送门">
    <h4>世界传送门</h4>
    <label>执行 Agent<select aria-label="传送门执行 Agent" value={actor||''} disabled={locked} onChange={event=>selectActor(event.target.value)}>
      <option value="" disabled>请选择 Agent</option>
      {actors.agents.map((agent:{id:string})=><option key={agent.id} value={agent.id}>{agent.id}</option>)}
    </select></label>
    <label>传送方向<select aria-label="传送方向" value={selected.id} disabled={locked} onChange={event=>{setSelection(event.target.value);setError('');}}>
      {portals.map(portal=><option key={portal.id} value={portal.id}>{portal.label}</option>)}
    </select></label>
    <p className="affordance-note">入口 [{format(selected.entry)}] · 出口 [{format(selected.exit)}]</p>
    {distance!==null?<small>距入口 {distance.toFixed(2)} m · 允许距离 {selected.entryRadius} m</small>:null}
    <div className="code-project-action-buttons">
      <button type="button" disabled={locked||!actor} onClick={()=>guardAsync('前往传送门',()=>commands.executeNavigation({actor,position:selected.entry}))}>前往入口</button>
      <button type="button" disabled={locked||!actor} onClick={()=>guardAsync('穿越传送门',()=>commands.executePortal({actor,portalId:selected.id}))}>穿越传送门</button>
      {locked&&(operation.running||navigation.running)?<button type="button" onClick={()=>commands.cancelAffordance(operation.running?target:actor)}>取消</button>:null}
    </div>
    <small>穿越需要空手、停止移动且出口安全；不会将传送结果记作步行。</small>
    {operation.feedback||navigation.feedback?<p className="affordance-feedback" role="status">{operation.feedback||navigation.feedback}</p>:null}
    {error||operation.error||navigation.error?<p className="affordance-reason" role="alert">{error||operation.error||navigation.error}</p>:null}
  </section>;
}
