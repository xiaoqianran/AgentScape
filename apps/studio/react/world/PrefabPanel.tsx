import {useEffect,useRef,useState} from 'react';

const MAX_BYTES=64*1024;
const position=(values:string[])=>{
  if(values.some(value=>!value.trim()||!Number.isFinite(Number(value))))throw new Error('请输入有效的实例坐标');
  return values.map(Number);
};
const failure=(cause:unknown)=>cause instanceof Error?cause.message:String(cause);
export function PrefabPanel({commands,selectedId,disabled=false}:{commands:any;selectedId?:string|null;disabled?:boolean}){
  const [name,setName]=useState('组合模板');
  const [ids,setIds]=useState('');
  const [json,setJson]=useState('');
  const [instanceId,setInstanceId]=useState('group');
  const [origin,setOrigin]=useState(['0','0','0']);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const file=useRef<HTMLInputElement|null>(null);
  const epoch=useRef(0),lock=useRef(false);
  useEffect(()=>{
    epoch.current++;lock.current=false;setBusy(false);setIds('');setMessage('');setError('');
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
    return JSON.parse(json);
  };
  const capture=()=>void run(async()=>{
    const token=epoch.current;
    const result=await commands.capturePrefab({name,ids:selected()});
    if(epoch.current!==token)return;
    setJson(JSON.stringify(result.value,null,2));
    setMessage('已捕获 '+result.value.members.length+' 个成员');
  });
  const instantiate=()=>void run(async()=>{
    const token=epoch.current,prefab=readDocument();
    const result=await commands.instantiatePrefab({prefab,instanceId,transform:{position:position(origin),quaternion:[0,0,0,1],scale:1}});
    if(epoch.current!==token)return;
    if(result.status!=='succeeded'||result.value?.committed!==true)throw new Error('Prefab 实例化未提交');
    setMessage('已实例化 '+result.appliedCount+' 个成员 · 可整组撤销');
  });
  const importFile=async(input:File|null)=>{
    if(!input)return;
    await run(async()=>{
      const token=epoch.current;
      if(input.size>MAX_BYTES)throw new Error('Prefab JSON 超过 64 KiB');
      const text=await input.text(),value=JSON.parse(text);
      if(value?.schema!=='agentscape.prefab'||value.schemaVersion!==1||!Array.isArray(value.members))throw new Error('不是受支持的 Prefab 文档');
      if(epoch.current!==token)return;
      setJson(text);setMessage('模板已读取；实例化时会完整校验依赖和成员');
    });
  };
  const download=()=>void run(async()=>{
    const value=readDocument();
    if(value?.schema!=='agentscape.prefab'||value.schemaVersion!==1)throw new Error('不是受支持的 Prefab 文档');
    const url=URL.createObjectURL(new Blob([json],{type:'application/json'}));
    try{const link=document.createElement('a');link.href=url;link.download='agentscape-prefab.json';document.body.append(link);link.click();link.remove();}
    finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
  });
  if(!commands?.capturePrefab||!commands?.instantiatePrefab)return null;
  return <details className="code-world-navigation" aria-label="Prefab 场景组合">
    <summary>Prefab 场景组合</summary>
    <label>模板名称<input aria-label="Prefab 模板名称" value={name} maxLength={100} disabled={disabled||busy} onChange={event=>setName(event.target.value)}/></label>
    <label>成员 ID（逗号分隔）<input aria-label="Prefab 成员 ID" value={ids} disabled={disabled||busy} onChange={event=>setIds(event.target.value)} placeholder="observer, station"/></label>
    <div className="code-project-action-buttons">
      <button type="button" disabled={disabled||busy||!selectedId} onClick={()=>setIds([...new Set([...selected(),selectedId!])].join(', '))}>添加选中对象</button>
      <button type="button" disabled={disabled||busy||!selected().length||!name.trim()} onClick={capture}>捕获模板</button>
    </div>
    <label>模板 JSON<textarea aria-label="Prefab JSON" rows={5} value={json} disabled={disabled||busy} onChange={event=>setJson(event.target.value)}/></label>
    <div className="code-project-action-buttons">
      <button type="button" disabled={disabled||busy} onClick={()=>file.current?.click()}>导入模板</button>
      <button type="button" disabled={disabled||busy||!json.trim()} onClick={download}>下载模板</button>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={event=>{void importFile(event.target.files?.[0]||null);event.target.value='';}}/>
    </div>
    <label>实例前缀<input aria-label="Prefab 实例前缀" value={instanceId} maxLength={64} disabled={disabled||busy} onChange={event=>setInstanceId(event.target.value)}/></label>
    <div className="code-world-nav-vector">
      {['X','Y','Z'].map((axis,i)=><label key={axis}>{axis}<input aria-label={'Prefab 位置 '+axis} type="number" step=".1" value={origin[i]} disabled={disabled||busy} onChange={event=>setOrigin(old=>old.map((value,n)=>n===i?event.target.value:value))}/></label>)}
    </div>
    <button type="button" disabled={disabled||busy||!json.trim()||!instanceId.trim()} onClick={instantiate}>{busy?'处理中…':'实例化组合'}</button>
    <small>最多 32 个受管对象；模板仅引用资产，不复制运行状态。请先准备所需资产。实例化整组撤销。</small>
    {message?<p role="status" className="affordance-feedback">{message}</p>:null}
    {error?<p role="alert" className="affordance-reason">{error}</p>:null}
  </details>;
}
