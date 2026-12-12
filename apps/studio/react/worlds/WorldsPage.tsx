import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { StudioIcon } from '../shared/StudioIcon';
import { worldPresentation } from './WorldPresentation';
import { PUBLISHED_CODE_WORLDS, loadPublishedCodeWorlds } from '../../code-project/PublishedCodeWorlds.js';
import { codeWorldUrl, sharedAuthoringWorldUrl } from '../../navigation/StudioRoutes.js';
import { SharedWorldRepository } from '../../code-project/SharedWorldRepository.js';
import { readCapabilityStatus } from '../../config/capabilityEntry.js';
import { useWorldPreview } from '../shared/useWorldPreview.js';
const SharedWorldHistory=lazy(()=>import('./SharedWorldHistory').then(module=>({default:module.SharedWorldHistory})));
const SharedWorldMerge=lazy(()=>import('./SharedWorldMerge').then(module=>({default:module.SharedWorldMerge})));
import { AuthoringWorldStore } from '../../persistence/AuthoringWorldStore.js';
import './WorldsPage.css';

type WorldDefinition = { id:string; title:string; number?:string; headline?:string; description?:string; facts?:string[]; worldFirst?:boolean };
type WorldResource = { id:string; label?:string; source?:string; current?:boolean; integrity?:string; provider?:string; jobId?:string };
type DraftWorld = { id:string; name?:string; updatedAt?:string };
type AuthoringControls = {
  subscribe:(listener:()=>void)=>()=>void;
  snapshot:()=>any;
  refresh?:()=>Promise<unknown>;
  open:(id:string)=>Promise<unknown>;
  createNew:()=>Promise<unknown>;
  rename?:(id:string,name:string)=>Promise<unknown>;
  restoreDeleted?:(id:string,version:number)=>Promise<unknown>;
  remove?:(id:string)=>Promise<unknown>;
};
type Props = {
  environments:WorldDefinition[];
  presentation:any;
  resources?:{ snapshot:()=>Record<string,WorldResource[]>; onChange:(listener:()=>void)=>(()=>void)|undefined }|null;
  authoring?:AuthoringControls|null;
  codeProjects?:{subscribe:(listener:()=>void)=>()=>void;snapshot:()=>any;refresh?:()=>Promise<unknown>}|null;
  beforeNavigate?:()=>Promise<void>;
  openBuiltinWorld:(id:string)=>Promise<unknown>;
  openGeneratedWorld?:(id:string)=>Promise<unknown>;
  enterAuthoringEditor?:(id:string|null)=>void;
  enterCurrentWorld?:()=>void;
  openCodeEditor?:()=>void;
  openBuild?:()=>void;
  onCollectionChange?:(collection:Collection)=>void;
};
const EMPTY_AUTHORING = Object.freeze({ worlds:[], status:null, loading:false, fileError:'' });
const emptySubscribe = () => () => {};
const emptySnapshot = () => EMPTY_AUTHORING;
type Collection = 'builtin'|'drafts'|'generated'|'code'|'shared';
type SharedEntry = {id:string;kind:'code-project'|'authoring-draft';name:string;version:number;updatedAt:string;digest:string};

function formatUpdatedAt(value:unknown) {
  if (!value) return '尚未保存';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return '时间未知';
  return new Intl.DateTimeFormat('zh-CN', {
    month:'short',
    day:'numeric',
    hour:'2-digit',
    minute:'2-digit'
  }).format(date);
}

function WorldPreview({ src, alt, iconSize, eager=false, worldId=null }: { src:string|null; alt:string; iconSize:number; eager?:boolean; worldId?:string|null }) {
  const image=useWorldPreview(worldId,src);
  const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[image]);
  return image && !failed
    ? <img src={image} alt={alt} loading={eager?'eager':'lazy'} onError={()=>setFailed(true)} />
    : <StudioIcon name="worlds" size={iconSize} />;
}

export function DraftWorldRow({
  world,
  currentId,
  dirty,
  busyKey,
  canManage,
  onOpen,
  onRename,
  onRemove,
  onPublish
}: {
  world:DraftWorld;
  currentId:string|null;
  dirty:boolean;
  busyKey:string|null;
  canManage:boolean;
  onOpen:(id:string)=>void;
  onRename:(id:string,name:string)=>Promise<boolean>;
  onRemove:(id:string)=>void;
  onPublish?:(id:string)=>void;
}) {
  const [editing,setEditing] = useState(false);
  const [name,setName] = useState(world.name || world.id);
  const isCurrent = currentId === world.id;
  const openKey = 'draft:' + world.id;
  const renameKey = 'rename:' + world.id;
  const removeKey = 'remove:' + world.id;

  useEffect(()=>{
    if (!editing) setName(world.name || world.id);
  },[editing,world.name,world.id]);

  const submitRename = async (event:any) => {
    event.preventDefault();
    const nextName = name.trim();
    if (!nextName) return;
    const saved = await onRename(world.id,nextName);
    if (saved) setEditing(false);
  };

  return (
    <article className={'world-list-row'+(isCurrent?' is-current':'')} data-world-id={world.id}>
      <div className="world-list-icon"><StudioIcon name="folder" size={24} /></div>
      <div className="world-list-copy">
        {editing ? (
          <form className="world-list-name-editor" onSubmit={submitRename}>
            <label htmlFor={'rename-'+world.id}>草稿名称</label>
            <input
              id={'rename-'+world.id}
              value={name}
              maxLength={80}
              autoFocus
              onChange={(event)=>setName(event.target.value)}
              onKeyDown={(event)=>{
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setEditing(false);
                }
              }}
            />
            <div className="world-list-name-actions">
              <button type="submit" disabled={!name.trim() || !!busyKey}>
                {busyKey===renameKey?'保存中…':'保存'}
              </button>
              <button type="button" disabled={busyKey===renameKey} onClick={()=>setEditing(false)}>取消</button>
            </div>
          </form>
        ) : <strong>{world.name || world.id}</strong>}
        <small className="world-list-meta">
          <span>{isCurrent?'当前草稿':'本机草稿'}</span>
          {isCurrent && dirty ? <span>有未保存修改</span> : null}
          <span>最近保存：<time dateTime={world.updatedAt}>{formatUpdatedAt(world.updatedAt)}</time></span>
        </small>
        <code title={world.id}>{world.id}</code>
      </div>
      {!editing ? (
        <div className="world-list-actions">
          <button
            className="world-list-open"
            type="button"
            disabled={!!busyKey}
            onClick={()=>onOpen(world.id)}
          >
            {busyKey===openKey?'正在打开…':isCurrent?'继续编辑':'打开'}
            <StudioIcon name="arrow" size={16} />
          </button>
          {onPublish ? <button type="button" disabled={!!busyKey}
            onClick={()=>onPublish(world.id)}>发布共享版本</button> : null}
          {canManage ? (
            <>
              <button
                type="button"
                disabled={!!busyKey}
                aria-label={'重命名'+(world.name || world.id)}
                onClick={()=>setEditing(true)}
              >重命名</button>
              <button
                className="world-list-danger"
                type="button"
                disabled={!!busyKey || isCurrent}
                title={isCurrent?'当前草稿不能删除':'删除草稿'}
                aria-label={'删除'+(world.name || world.id)}
                onClick={()=>onRemove(world.id)}
              >
                {busyKey===removeKey?'删除中…':'删除'}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

export function WorldsPage({ environments, presentation, resources=null, authoring=null, codeProjects=null, beforeNavigate, openBuiltinWorld, openGeneratedWorld, enterAuthoringEditor=()=>{}, enterCurrentWorld, openCodeEditor, openBuild, onCollectionChange }:Props) {
  const [resourceRevision,setResourceRevision] = useState(0);
  const [collection,setCollection] = useState<Collection>(()=>{
    const initial=new URLSearchParams(globalThis.location?.search || '').get('collection');
    return initial==='generated'||initial==='drafts'||initial==='code'||initial==='shared'?initial:'builtin';
  });
  const [publishedWorlds,setPublishedWorlds]=useState<ReadonlyArray<(typeof PUBLISHED_CODE_WORLDS)[number] & {local?:boolean}>>(PUBLISHED_CODE_WORLDS);
  const [catalogError,setCatalogError]=useState('');
  useEffect(()=>{
    if(collection!=='code')return;
    let request:AbortController|null=null;
    const refresh=()=>{
      request?.abort();
      const controller=new AbortController();
      request=controller;
      void loadPublishedCodeWorlds({signal:controller.signal}).then(worlds=>{
        if(!controller.signal.aborted){setPublishedWorlds(worlds);setCatalogError('');}
      }).catch(cause=>{
        if(!controller.signal.aborted)setCatalogError(cause instanceof Error?cause.message:'WORLD_CATALOG_UNAVAILABLE');
      });
    };
    refresh();
    window.addEventListener('focus',refresh);
    return ()=>{request?.abort();window.removeEventListener('focus',refresh);};
  },[collection]);
  const [query,setQuery] = useState('');
  const [busyKey,setBusyKey] = useState<string|null>(null);
  const [error,setError] = useState('');
  const tokenPanel=useRef<HTMLDetailsElement>(null);
  const [publishToken,setPublishToken]=useState('');
  const [sharedWorlds,setSharedWorlds]=useState<SharedEntry[]>([]);
  const [sharedLoading,setSharedLoading]=useState(false);
  const [sharedError,setSharedError]=useState('');
  const [historyId,setHistoryId]=useState<string|null>(()=>
    new URLSearchParams(globalThis.location?.search||'').get('history'));
  const sharedRepo=useMemo(()=>new SharedWorldRepository(),[]);
  const refreshShared=async()=>{
    setSharedLoading(true);setSharedError('');
    try{
      const status=await readCapabilityStatus();
      if(status.hostMode==='standalone')throw new Error('独立运行模式未配置共享世界仓库，本机作品仍可使用。');
      const worlds:SharedEntry[]=[];
      let offset:number|null=0;
      while(offset!==null){
        const response=await sharedRepo.list({limit:50,offset});
        worlds.push(...response.worlds);
        offset=response.nextOffset;
      }
      setSharedWorlds(worlds);
    }catch(cause){
      setSharedWorlds([]);
      setSharedError(cause instanceof Error?cause.message:'WORLD_REPOSITORY_OFFLINE');
    }finally{setSharedLoading(false);}
  };
  useEffect(()=>{if(collection==='shared')void refreshShared();},[collection]);
  const busy = useRef(false);
  useEffect(()=>resources?.onChange?.(()=>setResourceRevision(value=>value+1)),[resources]);
  const resourceSnapshot = useMemo(()=>resources?.snapshot?.() || { worlds:[] },[resources,resourceRevision]);
  const generatedWorlds = (resourceSnapshot.worlds || []).filter(item=>item.source==='generated');
  const authoringState:any = useSyncExternalStore(authoring?.subscribe || emptySubscribe,authoring?.snapshot || emptySnapshot,authoring?.snapshot || emptySnapshot);
  const drafts:DraftWorld[] = authoringState.worlds || [];
  const codeState:any=useSyncExternalStore(codeProjects?.subscribe || emptySubscribe,codeProjects?.snapshot || emptySnapshot,codeProjects?.snapshot || emptySnapshot);
  const localCodeWorlds:Array<{id:string;name?:string;updatedAt?:string}>=codeState.projects || [];
  const publishedIds=new Set<string>(publishedWorlds.map(world=>world.id));
  const localOnlyCodeWorlds=localCodeWorlds.filter(world=>!publishedIds.has(world.id));
  const authoringLoading = Boolean(authoringState.loading);
  const currentDraftId = authoringState.status?.active === false ? null : authoringState.status?.id || null;
  const current = worldPresentation(presentation || { id:'', title:'当前世界' });
  const needle=query.trim().toLocaleLowerCase();
  const matches=(...values:unknown[])=>!needle || values.some(value=>String(value || '').toLocaleLowerCase().includes(needle));
  const visibleBuiltins=environments.filter(world=>matches(worldPresentation(world).title,worldPresentation(world).description,world.id));
  const visibleDrafts=drafts.filter(world=>matches(world.name,world.id));
  const visibleGenerated=generatedWorlds.filter(world=>matches(world.label,world.id));
  const visiblePublishedCodeWorlds=publishedWorlds.filter(world=>matches(world.name,world.description,world.id));
  const visibleLocalCodeWorlds=localOnlyCodeWorlds.filter(world=>matches(world.name,world.id));
  const visibleShared=sharedWorlds.filter(world=>matches(world.name,world.id,world.kind));
  const counts={builtin:environments.length,drafts:drafts.length,generated:generatedWorlds.length,
    code:publishedWorlds.length+localOnlyCodeWorlds.length,shared:sharedWorlds.length};
  const visibleCount=collection==='builtin'?visibleBuiltins.length:collection==='drafts'?visibleDrafts.length:
    collection==='generated'?visibleGenerated.length:collection==='shared'?visibleShared.length:
    visiblePublishedCodeWorlds.length+visibleLocalCodeWorlds.length;
  const showDraftLoading=collection==='drafts' && authoringLoading && drafts.length===0;
  const canManageDrafts=Boolean(authoring?.rename && authoring?.remove);

  const run=async(key:string,operation:()=>Promise<unknown>)=>{
    if(busy.current) return null;
    busy.current=true;
    setBusyKey(key);
    setError('');
    try { return await operation(); }
    catch(cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，请重试。');
      return null;
    }
    finally {
      busy.current=false;
      setBusyKey(null);
    }
  };

  const navigateToWorld=(href:string)=>run('navigate',async()=>{
    await beforeNavigate?.();
    globalThis.location.assign(href);
  });
  const openCodeWorld=(published:string|null,local:string|null)=>{
    return navigateToWorld(codeWorldUrl(globalThis.location.href,{published,local}));
  };
  const openSharedWorld=(world:SharedEntry)=>{
    const href=world.kind==='code-project'
      ? codeWorldUrl(globalThis.location.href,{shared:world.id})
      : sharedAuthoringWorldUrl(globalThis.location.href,world.id);
    return navigateToWorld(href);
  };
  const publishDraft=async(id:string)=>{
    await run('publish:'+id,async()=>{
      if(!publishToken.trim()){
        if(tokenPanel.current){
          tokenPanel.current.open=true;
          tokenPanel.current.querySelector('input')?.focus();
        }
        throw new Error('请填写发布授权令牌后再次点击发布');
      }
      const record=await new AuthoringWorldStore().load(id);
      if(!record)throw new Error('请先保存创作草稿');
      const receipt=await sharedRepo.publish({kind:'authoring-draft',content:record,token:publishToken});
      if(receipt.commitStatus==='durability_unknown') setError('共享版本 v'+receipt.version+' 已提交，服务器尚未确认断电持久性。');
      await refreshShared();
    });
  };

  const create=async()=>{
    if(!authoring) return;
    const result=await run('new',()=>authoring.createNew());
    if(result) enterAuthoringEditor(null);
    else if(authoring.snapshot()?.fileError) setError(authoring.snapshot().fileError);
  };

  const openDraft=async(id:string)=>{
    if(!authoring) return;
    const result=await run('draft:'+id,()=>authoring.open(id));
    if(result) enterAuthoringEditor(id);
    else if(authoring.snapshot()?.fileError) setError(authoring.snapshot().fileError);
  };

  const refreshDrafts=async()=>{
    if(!authoring?.refresh) return;
    const result=await run('refresh',()=>authoring.refresh!());
    if(!result && authoring.snapshot()?.fileError) setError(authoring.snapshot().fileError);
  };

  const renameDraft=async(id:string,name:string)=>{
    if(!authoring?.rename) return false;
    const result=await run('rename:'+id,()=>authoring.rename!(id,name));
    if(!result && authoring.snapshot()?.fileError) setError(authoring.snapshot().fileError);
    return Boolean(result);
  };

  const removeDraft=async(id:string)=>{
    if(!authoring?.remove) return;
    const result=await run('remove:'+id,()=>authoring.remove!(id));
    if(!result && authoring.snapshot()?.fileError) setError(authoring.snapshot().fileError);
  };

  return <section className="worlds-page" data-product-page="worlds" aria-label="世界工作台">
    <header className="worlds-heading">
      <div>
        <div className="eyebrow"><span className="worlds-edition-mark" aria-hidden="true">✳</span> AGENTSCAPE / 世界图鉴</div>
        <span className="worlds-wordmark" aria-hidden="true">Worlds.</span>
        <h1>世界工作台</h1>
        <p>万千世界，始于想象。选择场景，创造空间，赋予世界新的生命。</p>
      </div>
      <div className="worlds-heading-aside">
        <div className="worlds-library-index" aria-hidden="true"><span>WORLD ATLAS</span><strong>{String(environments.length).padStart(2, '0')}</strong><small>可探索的示例场景</small></div>
      <div className="worlds-heading-actions">
        <a className="worlds-code-action" href="/home/">创作首页 ↗</a>
        <a className="worlds-code-action" href="/imagination/">灵感宇宙 ↗</a>
        {openCodeEditor ? <button type="button" className="worlds-code-action" onClick={openCodeEditor}>创建或打开代码世界</button> : null}
        <button type="button" className="worlds-primary-action" disabled={!authoring || !!busyKey} onClick={()=>void create()}>
          <StudioIcon name="plus" />
          {busyKey==='new'?'正在创建…':'新建草稿'}
        </button>
      </div>
      </div>
    </header>

    <section className="worlds-current" aria-label="当前世界">
      <div className="worlds-current-copy">
        <span className="worlds-current-label"><i />继续当前世界</span>
        <h2>{current.title}</h2>
        <p>{current.description || '回到画布，继续编辑你的场景。'}</p>
        <button className="worlds-current-action" type="button" disabled={!!busyKey} onClick={()=>enterCurrentWorld ? enterCurrentWorld() : void run('current',()=>openBuiltinWorld(presentation.id))}>
          进入编辑器
          <StudioIcon name="arrow" />
        </button>
        <small>场景编辑 · 物理交互 · 智能体任务</small>
      </div>
      <div className="worlds-current-preview"><WorldPreview src={current.preview} alt={current.title+'的场景预览'} iconSize={80} eager /><span>场景预览</span></div>
    </section>

    <div className="worlds-browser-heading">
      <div>
        <span className="worlds-section-kicker" aria-hidden="true">01 / COLLECTION</span>
        <h2>选择你的起点</h2>
        <p>从现成场景开始，或继续自己的创作。</p>
      </div>
      {collection==='shared' ? <button className="worlds-refresh" type="button" onClick={()=>void refreshShared()}
        disabled={sharedLoading}>{sharedLoading?'正在刷新…':'刷新共享世界'}</button> : null}
      {collection==='drafts' && authoring?.restoreDeleted && authoringState.deletedWorlds?.length>0 &&
        <details><summary>已删除草稿</summary>{authoringState.deletedWorlds.map((draft:any)=>
          <button key={draft.id} onClick={()=>run('restore:'+draft.id,()=>authoring.restoreDeleted!(draft.id,draft.version))}>恢复 {draft.name}</button>)}</details>}
      {collection==='drafts' && authoring?.refresh ? (
        <button className="worlds-refresh" type="button" disabled={!!busyKey || authoringLoading} onClick={()=>void refreshDrafts()}>
          {authoringLoading?'正在刷新…':'刷新草稿'}
        </button>
      ) : null}
    </div>

    <div className="worlds-controls">
      <div className="worlds-filters" role="group" aria-label="世界分类">
        {([['builtin','示例场景'],['drafts','我的草稿'],['generated','已生成'],['code','代码世界'],['shared','共享世界']] as const).map(([key,label])=><button key={key} type="button" aria-pressed={collection===key} onClick={()=>{setCollection(key);setError('');onCollectionChange?.(key);}}>{label}<span>{counts[key]}</span></button>)}
      </div>
      <label className="worlds-search"><StudioIcon name="search" size={16} /><input type="search" aria-label="搜索世界" placeholder="搜索名称或场景…" value={query} onChange={e=>setQuery(e.target.value)} /></label>
    </div>

    {['drafts','shared'].includes(collection) ? <details ref={tokenPanel}>
      <summary style={{cursor:'pointer'}}>共享发布与恢复授权{publishToken.trim()?'（已填写）':''}</summary>
      <label className="worlds-share-token">
      发布授权令牌 <input type="password" aria-label="共享世界发布授权令牌"
        autoComplete="off" placeholder="只用于明确发布，不保存在本机"
        value={publishToken} onChange={event=>setPublishToken(event.target.value)} />
      </label>
    </details> : null}
    {sharedError&&collection==='shared' ? <p role="status">共享目录暂时无法读取：{sharedError}</p> : null}
    {error ? <div className="worlds-error" role="alert"><span>操作未完成：{error}</span><button type="button" aria-label="关闭错误提示" onClick={()=>setError('')}><StudioIcon name="close" /></button></div> : null}

    <div className="worlds-results" aria-busy={!!busyKey || authoringLoading}>
      {showDraftLoading ? <div className="worlds-loading" role="status"><StudioIcon name="folder" size={24} /><span>正在读取本机草稿…</span></div> : null}
      {!showDraftLoading && collection==='builtin' ? <div className="worlds-grid">{visibleBuiltins.map((world,index)=>{
        const view=worldPresentation(world);
        const isCurrent=!presentation?.generated && presentation?.id===world.id;
        return <article key={world.id} className={'world-card'+(isCurrent?' is-current':'')} data-world-card={world.id}>
          <button className="world-card-preview" type="button" aria-label={'打开'+view.title} disabled={!!busyKey} onClick={()=>void run(world.id,()=>openBuiltinWorld(world.id))}><WorldPreview src={view.preview} alt="" iconSize={48} /><span>{view.category}</span>{isCurrent?<em>当前世界</em>:null}</button>
          <div className="world-card-body"><div className="world-card-title"><span aria-hidden="true">{String(index+1).padStart(2, '0')}</span><h3>{view.title}</h3></div><p>{view.description}</p></div>
          <button className="world-card-open" type="button" disabled={!!busyKey} onClick={()=>void run(world.id,()=>openBuiltinWorld(world.id))}><span>{busyKey===world.id?'正在打开…':isCurrent?'回到当前世界':'打开场景'}</span><StudioIcon name="arrow" size={17} /></button>
        </article>;
      })}</div> : null}

      {!showDraftLoading && collection==='drafts' ? <div className="worlds-list">
        {visibleDrafts.map((world)=><DraftWorldRow
          key={world.id}
          world={world}
          currentId={currentDraftId}
          dirty={Boolean(authoringState.status?.dirty)}
          busyKey={busyKey}
          canManage={canManageDrafts}
          onOpen={(id)=>void openDraft(id)}
          onRename={renameDraft}
          onRemove={(id)=>void removeDraft(id)}
          onPublish={(id)=>void publishDraft(id)}
        />)}
      </div> : null}

      {!showDraftLoading && collection==='generated' ? <div className="worlds-list">
        {visibleGenerated.map((world:any)=>{
          const key='generated:'+world.id;
          return <article className="world-list-row" key={world.id}>
            <div className="world-list-icon"><StudioIcon name="worlds" size={24} /></div>
            <div className="world-list-copy"><strong>{world.label || world.id}</strong><small className="world-list-meta"><span>{world.provider || '生成的世界'}</span><span>{world.integrity || '待验证'}</span></small><code title={world.id}>{world.id}</code></div>
            <div className="world-list-actions">
              <button type="button" disabled={!!busyKey || !openGeneratedWorld} onClick={()=>openGeneratedWorld && void run(key,()=>openGeneratedWorld(world.id))}>{busyKey===key?'正在打开…':'打开'}<StudioIcon name="arrow" size={16} /></button>
            </div>
          </article>;
        })}
      </div> : null}

      {collection==='shared' ? <div className="worlds-list" aria-label="共享世界目录">
        {visibleShared.map(world=><div className="shared-world-group" key={world.id}>
          <article className="world-list-row" data-shared-world={world.id}>
            <div className="world-list-icon"><StudioIcon name="worlds" size={24}/></div>
            <div className="world-list-copy"><strong>{world.name}</strong>
              <small className="world-list-meta"><span>{world.kind==='code-project'?'完整 Three.js 代码世界':'可视化创作草稿'}</span>
                <span>共享版本 v{world.version}</span><span>最近发布：{formatUpdatedAt(world.updatedAt)}</span></small>
              <code>{world.id}</code>
            </div>
            <div className="world-list-actions">
              <button type="button" disabled={!!busyKey} aria-expanded={historyId===world.id}
                onClick={()=>setHistoryId(value=>value===world.id?null:world.id)}>
                {historyId===world.id?'收起历史':'历史版本'}
              </button>
              <button type="button" disabled={!!busyKey}
                onClick={()=>openSharedWorld(world)}>{world.kind==='code-project'?'查看源码并选择运行':'导入并编辑'}<StudioIcon name="arrow" size={16}/></button>
            </div>
          </article>
          {historyId===world.id?<Suspense fallback={<span role="status">正在加载版本记录…</span>}><SharedWorldHistory navigateToWorld={navigateToWorld} world={world} repository={sharedRepo}
            publishToken={publishToken} onUpdated={refreshShared}/></Suspense>:null}
          {historyId===world.id&&world.kind==="code-project"?<Suspense fallback={null}><SharedWorldMerge id={world.id} repository={sharedRepo} navigateToWorld={navigateToWorld}/></Suspense>:null}
        </div>)}
      </div> : null}

      {collection==='code' ? <>{catalogError?<p role="alert">世界目录读取失败：{catalogError}</p>:null}<div className="worlds-grid" aria-label="代码世界作品">
        {visiblePublishedCodeWorlds.map((world,index)=><article className="world-card" data-code-world={world.slug} key={world.slug}>
          <button className="world-card-preview" type="button" aria-label={'打开'+world.name} disabled={!!busyKey} onClick={()=>openCodeWorld(world.slug,null)}>
            <WorldPreview worldId={world.id} src={world.local?null:world.thumbnailUrl} alt="" iconSize={48}/><span>Three.js</span>
          </button>
          <div className="world-card-body">
            <div className="world-card-title"><span aria-hidden="true">{String(index+1).padStart(2,'0')}</span><h3>{world.name}</h3></div>
            <p>{world.description}</p>
            <p>{localCodeWorlds.some(local=>local.id===world.id)?'已有本机编辑版本':world.local?'本机运行时作品 · 导入后显式运行':'首次打开将导入当前浏览器'}</p>
            {world.previewUrl?<a className="world-list-preview-link" href={world.previewUrl} target="_blank" rel="noopener noreferrer">独立体验<StudioIcon name="arrow" size={14}/></a>:null}
          </div>
          <button className="world-card-open" type="button" disabled={!!busyKey} onClick={()=>openCodeWorld(world.slug,null)}>在 Studio 中打开<StudioIcon name="arrow" size={16}/></button>
        </article>)}
      </div><div className="worlds-list" aria-label="代码世界列表">
        {visibleLocalCodeWorlds.map(world=><article className="world-list-row" data-code-project={world.id} key={world.id}>
          <div className="world-list-icon world-list-preview"><WorldPreview worldId={world.id} src={null} alt="" iconSize={24}/></div>
          <div className="world-list-copy"><strong>{world.name || world.id}</strong>
            <small className="world-list-meta"><span>当前浏览器的代码世界</span><span>最近保存：{formatUpdatedAt(world.updatedAt)}</span></small>
            <code>{world.id}</code>
          </div>
          <div className="world-list-actions">
            <button type="button" disabled={!!busyKey} onClick={()=>openCodeWorld(null,world.id)}>继续编辑<StudioIcon name="arrow" size={16}/></button>
          </div>
        </article>)}
      </div></> : null}

      {!visibleCount && !showDraftLoading && !(collection==='shared'&&sharedLoading) ? <div className="worlds-empty"><StudioIcon name={query?'search':collection==='drafts'?'folder':'worlds'} size={32} /><h3>{query?'没有找到匹配的世界':collection==='drafts'?'给新想法一个空白场景':collection==='code'?'还没有代码世界':collection==='shared'?'共享目录暂无世界':'还没有生成的世界'}</h3><p>{query?'换一个关键词，或清除搜索。':collection==='drafts'?'新建草稿后，可以从资源库添加物体并保存到本机。':collection==='code'?'可以从代码世界入口创建，或打开已发布的示例。':collection==='shared'?'由浏览器明确发布的世界会显示在这里；发布需要管理员令牌。':'前往生成工作台，描述你想要的环境。生成结果会保存在这里。'}</p>{query ? <button type="button" onClick={()=>setQuery('')}>清除搜索</button> : collection==='drafts' ? <button type="button" disabled={!authoring || !!busyKey} onClick={()=>void create()}>新建草稿</button> : openBuild ? <button type="button" onClick={openBuild}>前往生成工作台<StudioIcon name="arrow" size={16} /></button> : null}</div> : null}
    </div>

    <footer className="worlds-footer"><span>{showDraftLoading?'正在读取…':`${visibleCount} 个${collection==='builtin'?'示例场景':collection==='drafts'?'草稿':collection==='code'?'代码世界':collection==='shared'?'共享世界':'生成世界'}`}</span><span>本机草稿保存在当前浏览器；共享世界保存到 Studio 所在服务器，可供其他浏览器访问</span></footer>
  </section>;
}
