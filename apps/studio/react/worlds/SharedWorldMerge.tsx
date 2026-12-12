import {useMemo,useState} from 'react';
import type {SharedWorldRepository} from '../../code-project/SharedWorldRepository.js';
import {previewLocalCodeMerge,saveLocalCodeMerge} from '../../code-project/WorldBranchMerge.js';
import {AuthoringWorldStore} from '../../persistence/AuthoringWorldStore.js';
import {codeWorldUrl} from '../../navigation/StudioRoutes.js';

const scopeNames:Record<string,string>={project:'项目',file:'源码',resource:'资源'};
const changeNames:Record<string,string>={added:'新增',deleted:'删除',modified:'修改','entry-file-missing':'入口文件缺失'};
const stateNames:Record<string,string>={state:'自定义状态',runtime:'运行快照',edits:'原生对象编辑',machines:'状态机',semanticReviews:'物品语义修正'};

export function SharedWorldMerge({id,repository,navigateToWorld}:{
  id:string;repository:SharedWorldRepository;navigateToWorld?:(href:string)=>Promise<unknown>;
}){
  const store=useMemo(()=>new AuthoringWorldStore({databaseName:'agentscape-code-projects'}),[]);
  const [base,setBase]=useState(()=>String(repository.versionOf(id)??''));
  const [preview,setPreview]=useState<Awaited<ReturnType<typeof previewLocalCodeMerge>>|null>(null);
  const [saved,setSaved]=useState<{id:string;name:string}|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const review=async()=>{
    setBusy(true);setError('');setPreview(null);setSaved(null);
    try{setPreview(await previewLocalCodeMerge({id,baseVersion:Number(base),repository,store}));}
    catch(cause){setError(cause instanceof Error?cause.message:String(cause));}
    finally{setBusy(false);}
  };
  const save=async()=>{
    if(!preview||preview.status!=='mergeable')return;
    setBusy(true);setError('');
    try{setSaved(await saveLocalCodeMerge({preview,repository,store}));}
    catch(cause){setError(cause instanceof Error?cause.message:String(cause));setPreview(null);}
    finally{setBusy(false);}
  };
  return <section className="shared-world-history" aria-label="本机与共享世界三方合并">
    <div className="shared-history-header"><strong>分支合并 · 源码与资源</strong></div>
    <small className="shared-history-footnote">选择本机草稿与共享版本真正的共同起点。只合并已保存的源码、名称、入口及资源；不覆盖本机或线上版本，不执行代码，不携带运行状态。默认基线仅供参考。</small>
    <div className="shared-history-actions">
      <label>共同基线版本 <input aria-label="合并共同基线版本" type="number" min={1} step={1} value={base}
        disabled={busy} onChange={event=>{setBase(event.target.value);setPreview(null);setSaved(null);setError('');}}/></label>
      <button type="button" disabled={busy||!Number.isSafeInteger(Number(base))||Number(base)<1}
        onClick={()=>void review()}>预览三方合并</button>
    </div>
    {error?<p role="alert" className="shared-history-error">合并失败：{error}</p>:null}
    {preview?<div className="shared-history-preview" aria-label="三方合并结果">
      <strong>共同起点 v{preview.baseVersion} · 本机草稿 #{preview.localVersion} · 共享 v{preview.headVersion}</strong>
      {preview.status==='conflict'?<>
        <p>存在 {preview.conflicts.length} 项冲突，未生成合并草稿。请先在各自分支调整这些项目。</p>
        <ul>{preview.conflicts.slice(0,100).map((item,index)=><li key={index}>
          {scopeNames[item.scope]} · {item.key}：本机{changeNames[item.local]||item.local} / 共享{changeNames[item.remote]||item.remote}
        </li>)}</ul>
        {preview.conflicts.length>100?<small>仅展示前 100 项；所有冲突都会阻止保存。</small>:null}
      </>:<>
        <p>无冲突。入口：{preview.project?.entry||'main.js'} · {1+Object.keys(preview.project?.files||{}).length} 个代码文件 · {Object.keys(preview.project?.resources||{}).length} 份资源。</p>
        <small>模块依赖已检查；运行行为和物理状态尚未验证。</small>
        {preview.omittedState.length?<p>独立草稿不携带：{preview.omittedState.map(key=>stateNames[key]||key).join('、')}。原始数据不变。</p>:null}
        <div className="shared-history-actions">
          <button type="button" disabled={busy||Boolean(saved)} onClick={()=>void save()}>保存合并为独立源码草稿</button>
        </div>
      </>}
    </div>:null}
    {saved?<p role="status">已创建独立合并草稿。 <a href={codeWorldUrl(globalThis.location.href,{local:saved.id})} onClick={event=>{
      if(!navigateToWorld||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
      event.preventDefault();void navigateToWorld(event.currentTarget.href);
    }}>打开合并草稿（仅源码）</a></p>:null}
  </section>;
}
