import {useEffect,useRef,useState} from 'react';
import {buildPrefabDraft,parsePrefabDraft} from './PrefabDraft.js';

const MAX_BYTES=64*1024;
const failure=(cause:unknown)=>cause instanceof Error?cause.message:String(cause);
export function PrefabPanel({commands,selectedId,disabled=false}:{commands:any;selectedId?:string|null;disabled?:boolean}){
  const [name,setName]=useState('组合模板');
  const [ids,setIds]=useState('');
  const [json,setJson]=useState('');
  const [instanceId,setInstanceId]=useState('group');
  const [origin,setOrigin]=useState(['0','0','0']);
  const [yaw,setYaw]=useState('0'),[scale,setScale]=useState('1');
  const [edits,setEdits]=useState<Record<string,{id?:string;position?:string[];scale?:string}>>({});
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const file=useRef<HTMLInputElement|null>(null);
  const epoch=useRef(0),lock=useRef(false);
  useEffect(()=>{
    epoch.current++;lock.current=false;setBusy(false);setIds('');setEdits({});setMessage('');setError('');
    return ()=>{epoch.current++;};
  },[commands]);
  const selected=()=>[...new Set(ids.split(/[\s,，]+/).filter(Boolean))];
  const run=async(operation:()=>Promise<void>)=>{
    if(disabled||lock.current)return;
    const token=epoch.current;lock.current=true;setBusy(true);setError('');setMessage('');
    try{await operation();}
    catch(cause){if(epoch.current===token)setError(failure(cause));}
    finally{if(epoch.current===token){lock.current=false;setBusy(false);}}
  };
  const readDocument=()=>{
    if(new Blob([json]).size>MAX_BYTES)throw new Error('Prefab JSON 超过 64 KiB');
    return parsePrefabDraft(JSON.parse(json));
  };
  const capture=()=>void run(async()=>{
    const token=epoch.current;
    const result=await commands.capturePrefab({name,ids:selected()});
    if(epoch.current!==token)return;
    setJson(JSON.stringify(result.value,null,2));setEdits({});
    setMessage('已捕获 '+result.value.members.length+' 个成员');
  });
  const preflight=()=>void run(async()=>{
    const token=epoch.current,{request}=buildPrefabDraft(readDocument(),instanceId,origin,yaw,scale,edits);
    const {value,revision}=await commands.preflightPrefab(request);
    if(epoch.current!==token)return;
    const missing=value.members.flatMap((member:any)=>member.purposes.filter((p:any)=>p.status!=='available')
      .map((p:any)=>member.memberId+': '+p.recipe+'@'+p.version+(p.status==='missing'?' 未安装':' 未检查')));
    const details=[...value.diagnostics.map((d:any)=>d.memberId+': '+d.code),...missing];
    setMessage([value.canInstantiate?'静态依赖预检通过':'静态依赖预检未通过',
      ...details,'场景版本 '+revision+'，实例化时重新校验；未验证角色授权、路径或碰撞'].join('；'));
  });
  const instantiate=()=>void run(async()=>{
    const token=epoch.current,prefab=readDocument();
    const {request}=buildPrefabDraft(prefab,instanceId,origin,yaw,scale,edits);
    const result=await commands.instantiatePrefab(request);
    if(epoch.current!==token)return;
    if(result.status!=='succeeded'||result.value?.committed!==true)throw new Error('Prefab 实例化未提交');
    setMessage('已实例化 '+result.appliedCount+' 个成员 · 可整组撤销');
  });
  const importFile=async(input:File|null)=>{
    if(!input)return;
    await run(async()=>{
      const token=epoch.current;
      if(input.size>MAX_BYTES)throw new Error('Prefab JSON 超过 64 KiB');
      const text=await input.text();
      parsePrefabDraft(JSON.parse(text));
      if(epoch.current!==token)return;
      setJson(text);setEdits({});setMessage('模板已读取；实例化时会完整校验依赖和成员');
    });
  };
  const download=()=>void run(async()=>{
    readDocument();
    const url=URL.createObjectURL(new Blob([json],{type:'application/json'}));
    try{const link=document.createElement('a');link.href=url;link.download='agentscape-prefab.json';document.body.append(link);link.click();link.remove();}
    finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
  });
  if(!commands?.capturePrefab||!commands?.instantiatePrefab)return null;
  let draft:any=null,members:any[]=[],previewError='';
  if(json.trim())try{const prefab=readDocument();members=prefab.members;draft=buildPrefabDraft(prefab,instanceId,origin,yaw,scale,edits);}catch(cause){previewError=failure(cause);}
  const changeMember=(id:string,patch:Partial<{id:string;position:string[];scale:string}>)=>setEdits(old=>({...old,[id]:{...old[id],...patch}}));
  return <details className="code-world-navigation" aria-label="Prefab 场景组合">
    <summary>Prefab 场景组合</summary>
    <label>模板名称<input aria-label="Prefab 模板名称" value={name} maxLength={100} disabled={disabled||busy} onChange={event=>setName(event.target.value)}/></label>
    <label>成员 ID（逗号分隔）<input aria-label="Prefab 成员 ID" value={ids} disabled={disabled||busy} onChange={event=>setIds(event.target.value)} placeholder="observer, station"/></label>
    <div className="code-project-action-buttons">
      <button type="button" disabled={disabled||busy||!selectedId} onClick={()=>setIds([...new Set([...selected(),selectedId!])].join(', '))}>添加选中对象</button>
      <button type="button" disabled={disabled||busy||!selected().length||!name.trim()} onClick={capture}>捕获模板</button>
    </div>
    <label>模板 JSON<textarea aria-label="Prefab JSON" rows={5} value={json} disabled={disabled||busy} onChange={event=>{setJson(event.target.value);setEdits({});}}/></label>
    <div className="code-project-action-buttons">
      <button type="button" disabled={disabled||busy} onClick={()=>file.current?.click()}>导入模板</button>
      <button type="button" disabled={disabled||busy||!json.trim()} onClick={download}>下载模板</button>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={event=>{void importFile(event.target.files?.[0]||null);event.target.value='';}}/>
    </div>
    <label>实例前缀<input aria-label="Prefab 实例前缀" value={instanceId} maxLength={64} disabled={disabled||busy} onChange={event=>setInstanceId(event.target.value)}/></label>
    <div className="code-world-nav-vector">
      {['X','Y','Z'].map((axis,i)=><label key={axis}>{axis}<input aria-label={'Prefab 位置 '+axis} type="number" step=".1" value={origin[i]} disabled={disabled||busy} onChange={event=>setOrigin(old=>old.map((value,n)=>n===i?event.target.value:value))}/></label>)}
    </div>
    <div className="code-world-nav-vector">
      <label>旋转 Y (°)<input aria-label="Prefab 整体旋转" type="number" min={-360} max={360} step="15" value={yaw} disabled={disabled||busy} onChange={event=>setYaw(event.target.value)}/></label>
      <label>缩放<input aria-label="Prefab 整体缩放" type="number" min={.05} max={20} step=".1" value={scale} disabled={disabled||busy} onChange={event=>setScale(event.target.value)}/></label>
    </div>
    {members.length?<details aria-label="Prefab 成员覆盖">
      <summary>成员覆盖与位置预览</summary>
      <small>覆盖只用于本次实例化，不修改模板；碰撞、资源和 ID 冲突仍由运行时核验。</small>
      {members.map((member:any)=>{
        const edit=Object.hasOwn(edits,member.id)?edits[member.id]:{},local=edit.position??member.transform.position.map(String);
        const item=draft?.preview.find((p:any)=>p.memberId===member.id);
        return <fieldset key={member.id} disabled={disabled||busy}>
          <legend>{member.id}</legend>
          <label>实例 ID<input aria-label={'Prefab '+member.id+' 实例 ID'} value={edit.id??''} placeholder={instanceId+'_'+member.id} onChange={event=>changeMember(member.id,{id:event.target.value})}/></label>
          <div className="code-world-nav-vector">{['X','Y','Z'].map((axis,i)=><label key={axis}>{axis}<input aria-label={'Prefab '+member.id+' 局部 '+axis} type="number" step=".1" value={local[i]} onChange={event=>changeMember(member.id,{position:local.map((v:string,n:number)=>n===i?event.target.value:v)})}/></label>)}</div>
          <label>局部缩放<input aria-label={'Prefab '+member.id+' 局部缩放'} type="number" min={.05} max={20} step=".1" value={edit.scale??String(member.transform.scale)} onChange={event=>changeMember(member.id,{scale:event.target.value})}/></label>
          {item?<small>世界位置：{item.transform.position.map((v:number)=>v.toFixed(2)).join(', ')} · 缩放 {item.transform.scale.toFixed(2)}</small>:null}
          <button type="button" disabled={!Object.hasOwn(edits,member.id)} onClick={()=>setEdits(old=>Object.fromEntries(Object.entries(old).filter(([id])=>id!==member.id)))}>恢复模板成员</button>
        </fieldset>;
      })}
    </details>:null}
    {previewError?<p className="affordance-reason" role="status">{previewError}</p>:null}
    {commands.preflightPrefab?<button type="button" disabled={disabled||busy||!draft} onClick={preflight}>检查依赖</button>:null}
    <button type="button" disabled={disabled||busy||!draft} onClick={instantiate}>{busy?'处理中…':'实例化组合'}</button>
    <small>最多 32 个受管对象；模板仅引用资产，不复制运行状态。请先准备所需资产。实例化整组撤销。</small>
    {message?<p role="status" className="affordance-feedback">{message}</p>:null}
    {error?<p role="alert" className="affordance-reason">{error}</p>:null}
  </details>;
}
