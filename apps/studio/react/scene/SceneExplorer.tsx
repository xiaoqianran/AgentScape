import { StudioIcon } from '../shared/StudioIcon';
import { assetDisplayName } from '../shared/ResourcePresentation';
import './SceneExplorer.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { ASSET_DRAG_MIME } from '../../editor/AssetPlacementController.js';
import { collectStudioSceneProjection, sceneRowIsSelected, visibleSceneHierarchy } from '../../scene/SceneObjectProjection.js';
import { useStudioStore } from '../state/studioStore';
import { subscribeSceneRefresh } from '../../scene/SceneRefreshScheduler.js';

type EnvironmentDefinition = {
  id?: string;
  title?: string;
};

type EventBus = {
  on: (type: string, listener: () => void) => (() => void) | undefined;
};

type WorldLike = {
  environment?: { id?: string; title?: string; label?: string; interactions?: Array<{ id:string; contractId?:string; label?:string; object?:{name?:string} }> } | null;
  queries: { listObjects: () => Array<{ id:string; asset?:string; assetId?:string; type?:string; label?:string }> };
  events: EventBus;
};

type EditorLike = {
  organization?:{flags:(id:string)=>{locked:boolean;hidden:boolean;grouped:boolean;frozen:boolean}};
  toggleSelection?:(id:string)=>void;
  selectedId?: string | null;
  selectSelection: (selection:{source:'authoring'|'runtime'|'environment';id:string}|null)=>unknown;
  select: (id: string | null) => unknown;
};

type AuthoringLike = {
  export: () => { root?: unknown } | null;
};

type SceneExplorerProps = {
  lessonScene?:boolean;
  displayTitle?:string;
  world: WorldLike;
  editor: EditorLike;
  authoring?: AuthoringLike | null;
  environmentDefinition: EnvironmentDefinition;
  resources: {
    snapshot: () => {
      assets?: Array<{
        id: string;
        label?: string;
        type?: string;
        source?: string;
        actions?: string[];
      }>;
    };
    onChange: (listener: () => void) => (() => void);
  };
  placement: {
    beginDrag: (assetId: string) => boolean;
    cancelDrag: () => void;
    placeAtCenter: (assetId: string) => Promise<unknown>;
  };
  openLibrary?: () => void;
  openCreate?: () => void;
  openInspect?: () => void;
  setStyle?: (reference: string) => Promise<{ value?: { status?: string; warnings?: string[] } }>;
  getStyle?: () => string | null;
};

const SCENE_REFRESH_EVENTS = [
  'object.spawned',
  'object.removed',
  'object.duplicated',
  'scene.restored',
  'scene.cleared',
  'environment.replaced',
  'style.changed',
  'authoring.changed'
] as const;

export function SceneExplorerView({
  lessonScene=false,
  displayTitle,
  world,
  editor,
  authoring = null,
  environmentDefinition,
  resources,
  placement,
  openLibrary = () => {},
  openCreate = () => {},
  openInspect = () => {},
  setStyle,
  getStyle
}: SceneExplorerProps) {
  const selection = useStudioStore((state) => state.editor.selection);
  const worldPresentation = useStudioStore((state) => state.view.worldPresentation);
  const [revision, setRevision] = useState(0);
  const [resourceRevision, setResourceRevision] = useState(0);
  const [tab, setTab] = useState<'objects' | 'assets'>('objects');
  useEffect(()=>{if(lessonScene)setTab('objects');},[lessonScene]);
  const [query, setQuery] = useState('');
  const [collapsedGroups,setCollapsedGroups]=useState<Set<string>>(()=>new Set());
  const [collapsedNodes,setCollapsedNodes]=useState<Set<string>>(()=>new Set());
  const panelBody=useRef<HTMLDivElement|null>(null);
  const revealKey=useRef<string|null>(null);
  const searching=Boolean(query.trim());
  const toggle=(setter:(update:(current:Set<string>)=>Set<string>)=>void,key:string)=>setter(current=>{
    const next=new Set(current);
    if(next.has(key))next.delete(key);else next.add(key);
    return next;
  });
  const [style, updateStyle] = useState('');
  const [styleBusy, updateStyleBusy] = useState(false);
  const [styleMessage, updateStyleMessage] = useState('');
  useEffect(() => {
    const current = getStyle?.();
    updateStyle(current?.startsWith('builtin/') ? `builtin://${current.slice(8)}` : current || '');
  }, [revision, getStyle]);

  useLayoutEffect(() => subscribeSceneRefresh(
    world.events,
    [...SCENE_REFRESH_EVENTS,'editor.organization'],
    () => setRevision((value) => value + 1)
  ), [world]);

  useEffect(() => resources.onChange(() => setResourceRevision((value) => value + 1)), [resources]);

  const environment = world.environment;
  const title = displayTitle || worldPresentation?.title || environment?.title || environment?.label || environmentDefinition.title || environment?.id || 'World';
  const environmentId = worldPresentation?.id || environment?.id || environmentDefinition.id || 'environment';

  // Keep scene structure independent from selection and inspector-only revisions.
  const projection = useMemo(() => collectStudioSceneProjection({
    runtimeObjects:lessonScene?[]:world.queries.listObjects(),
    authoringDocument:authoring?.export?.() || null,
    environment:{
      id:environmentId,
      title,
      interactions:lessonScene?[]:environment?.interactions || []
    }
  }), [lessonScene,authoring, environmentId, revision, title, world.queries]);

  useEffect(()=>{
    setCollapsedGroups(new Set());
    setCollapsedNodes(new Set(lessonScene?['authoring:academy-island','authoring:academy-crystal']:[]));
    setQuery('');
  },[environmentId,lessonScene]);
  const matchesRow=(record:any)=>[assetDisplayName(record.assetId || record.type,record.label),record.label,record.id,record.assetId,record.type,record.source]
    .filter(Boolean).some(value=>String(value).toLowerCase().includes(query.trim().toLowerCase()));
  const filterRows=(rows:any[])=>searching?rows.filter(matchesRow):rows;

  const visibleRuntimeObjects = useMemo(
    () => filterRows(projection.runtimeRows),
    [projection.runtimeRows,query]
  );
  const visibleAuthoringObjects = useMemo(
    () => visibleSceneHierarchy(projection.authoringRows,matchesRow,searching,collapsedNodes),
    [projection.authoringRows,query,collapsedNodes]
  );
  const environmentCount=projection.environmentRows.filter(row=>row.kind==='environment-interaction').length;
  const visibleEnvironmentInteractions=useMemo(
    () => filterRows(projection.environmentRows.filter(row=>row.kind==='environment-interaction')),
    [projection.environmentRows,query]
  );

  const assets = useMemo(() => resources.snapshot().assets || [], [resourceRevision, resources]);
  const visibleAssets = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return assets;
    return assets.filter((asset) => (
      [assetDisplayName(asset.id,asset.label),asset.label, asset.id, asset.type, asset.source, ...(asset.actions || [])]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle))
    ));
  }, [assets, query]);

  const selectedIds=selection?.ids?new Set(selection.ids):null;
  const runtimeSelected=(record:any)=>selectedIds?.has(record.id) ?? sceneRowIsSelected(record,selection);
  const rowStatus=(id:string)=>{
    const flags=editor.organization?.flags(id);
    return [flags?.hidden&&'隐藏',flags?.locked&&'锁定',flags?.grouped&&'组',flags?.frozen&&'冻结',id].filter(Boolean).join(' · ');
  };
  const editing=useStudioStore(state=>state.editor.interactionMode==='edit');

  const selectAuthoringObject = (id: string) => {
    editor.selectSelection({ source:'authoring', id });

  };
  const selectEnvironmentInteraction = (id: string) => {
    editor.selectSelection({ source:'environment', id });
  };

  const startAssetDrag = (event: DragEvent, assetId: string) => {
    if (!placement.beginDrag(assetId)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(ASSET_DRAG_MIME, assetId);
    event.dataTransfer.setData('text/plain', assetId);
    event.dataTransfer.effectAllowed = 'copy';
  };

  const selectedRow=projection.rows.find(row=>row.kind!=='environment'&&sceneRowIsSelected(row,selection));
  const shownEnvironmentRows=visibleEnvironmentInteractions.slice(0,100);
  if(selectedRow?.source==='environment'&&visibleEnvironmentInteractions.some(row=>row.key===selectedRow.key)&&!shownEnvironmentRows.some(row=>row.key===selectedRow.key)){
    shownEnvironmentRows[99]=selectedRow;
  }
  const groupIsOpen=(source:string)=>searching||!collapsedGroups.has(source);
  const authoringMatchCount=searching?visibleAuthoringObjects.filter(row=>!row.contextOnly).length:projection.authoringRows.length;
  const rowList=()=>Array.from(panelBody.current?.querySelectorAll<HTMLButtonElement>('button.scene-object-row')||[])
    .filter(button=>button.getClientRects().length>0);
  const focusRow=(key:string)=>rowList().find(button=>button.dataset.sceneKey===key)?.focus();
  const navigateRows=(event:KeyboardEvent<HTMLDivElement>)=>{
    const target=event.target;
    if(!(target instanceof HTMLButtonElement)||!target.classList.contains('scene-object-row'))return;
    if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key)||event.altKey||event.ctrlKey||event.metaKey)return;
    const rows=rowList(),index=rows.indexOf(target);
    if(index<0)return;
    event.preventDefault();event.stopPropagation();
    const next=event.key==='Home'?0:event.key==='End'?rows.length-1:event.key==='ArrowDown'?Math.min(index+1,rows.length-1):Math.max(index-1,0);
    rows[next]?.focus();
  };
  useLayoutEffect(()=>{
    if(revealKey.current&&tab==='objects'){
      focusRow(revealKey.current);
      revealKey.current=null;
    }
  });
  const revealSelection=()=>{
    if(!selectedRow)return;
    revealKey.current=selectedRow.key;
    setTab('objects');setQuery('');
    setCollapsedGroups(current=>{const next=new Set(current);next.delete(selectedRow.source);return next;});
    setCollapsedNodes(current=>{
      const next=new Set(current),byKey=new Map(projection.authoringRows.map(row=>[row.key,row]));
      const seen=new Set<string>();
      let row:any=selectedRow;
      while(row&&!seen.has(row.key)){seen.add(row.key);next.delete(row.key);row=byKey.get(row.parentKey);}
      return next;
    });
  };
  const groupHeading=(source:string,label:string,visible:number,total:number,id:string)=>(
    <button type="button" className="scene-section-heading scene-section-toggle"
      aria-expanded={groupIsOpen(source)} aria-controls={id}
      disabled={searching} onClick={()=>toggle(setCollapsedGroups,source)}>
      <StudioIcon name="chevron" size={13}/><span>{label}</span><small>{searching?visible+' / '+total:total}</small>
    </button>
  );

  const runtimeCount=projection.runtimeRows.length;
  const authoringCount=projection.authoringRows.length;
  const sceneCount=runtimeCount + authoringCount + environmentCount;

  return (
    <>
      <div className="scene-panel-heading">
        <div>
          <span className="scene-eyebrow">场景</span>
          <strong id="scene-world-title">{title}</strong>
          <div className="product-flow" aria-label="World workflow">
            <span>环境</span><i>→</i><span>对象</span><i>→</i><span>状态</span>
          </div>
        </div>
        <span id="scene-object-count" className="scene-count">{tab === 'objects' ? sceneCount : assets.length}</span>
      </div>

      <div className="scene-panel-tabs" role="group" aria-label="场景侧栏内容">
        <button type="button" className={tab === 'objects' ? 'active' : ''} aria-pressed={tab === 'objects'} onClick={() => { setTab('objects'); setQuery(''); }}>
          场景对象
        </button>
        {!lessonScene&&<button type="button" className={tab === 'assets' ? 'active' : ''} aria-pressed={tab === 'assets'} onClick={() => { setTab('assets'); setQuery(''); }}>
          添加资源
        </button>}
      </div>

      <div className="scene-panel-body" ref={panelBody} onKeyDown={navigateRows}>
        {tab === 'objects' ? (
          <>
            {!lessonScene&&<div className="scene-world-card" data-source="environment">
              <span className="scene-world-dot" />
              <div>
                <strong id="scene-environment-id">{environmentId}</strong>
                <small>当前场景环境</small>
              </div>
            </div>}
            {!lessonScene&&setStyle ? <label className="scene-style-control">视觉风格
              <select aria-label="视觉风格" value={style} disabled={styleBusy} onChange={async event => {
                const requested = event.target.value;
                if (!requested) return;
                updateStyleBusy(true); updateStyleMessage('正在准备风格…');
                try {
                  const result = await setStyle(requested);
                  updateStyle(requested);
                  updateStyleMessage(result.value?.status === 'deferred' ? '风格已保存，等待渲染' : result.value?.warnings?.length ? '风格已应用，部分材质保持原样' : '风格已应用');
                } catch { updateStyleMessage('风格切换失败，已保留原风格'); }
                finally { updateStyleBusy(false); }
              }}>
                <option value="" disabled>原始材质</option>
                {style && !style.startsWith('builtin://') ? <option value={style}>自定义风格</option> : null}
                <option value="builtin://realistic">Realistic</option>
                <option value="builtin://toon">Toon</option>
                <option value="builtin://ink">黑白钢笔画 / Ink</option>
                <option value="builtin://low-poly">Low Poly</option>
              </select>
              {styleMessage ? <span role="status">{styleMessage}</span> : null}
            </label> : null}
            <div className="scene-search-tools">
            <label className="scene-search">
              <StudioIcon name="search" size={15}/>
              <span className="sr-only">搜索场景对象</span>
              <input
                id="scene-object-search"
                name="sceneObjectSearch"
                type="search"
                value={query}
                placeholder="搜索场景对象…"
                aria-label="搜索场景对象"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={event=>{
                  if(event.key==='ArrowDown'){event.preventDefault();rowList()[0]?.focus();}
                  if(event.key==='Escape'&&query){event.preventDefault();event.stopPropagation();setQuery('');}
                }}
              />
            </label>
            <div className="scene-search-meta">
              <span role="status">{searching?'匹配 '+(visibleRuntimeObjects.length+visibleEnvironmentInteractions.length+authoringMatchCount)+' 项':sceneCount+' 个对象'}</span>
              <button type="button" disabled={!selectedRow} onClick={revealSelection}>定位选中对象</button>
            </div>
            </div>

            {!lessonScene&&<>{groupHeading('runtime','Runtime 场景实体',visibleRuntimeObjects.length,runtimeCount,'scene-object-list')}
            <div id="scene-object-list" className="scene-object-list" data-source="runtime" hidden={!groupIsOpen('runtime')}>
              {visibleRuntimeObjects.length === 0 ? (
                <div className="scene-empty">{runtimeCount ? '没有匹配的对象' : '场景中还没有对象'}</div>
              ) : visibleRuntimeObjects.map((record: any) => (
                <button
                  key={record.key}
                  type="button"
                  className={'scene-object-row' + (runtimeSelected(record) ? ' active' : '')}
                  data-object-id={record.id}
                  data-scene-key={record.key}
                  data-source={record.source}
                  aria-pressed={runtimeSelected(record)}
                  title="Ctrl / ⌘ 或 Shift 单击多选"
                  onClick={event=>editing && editor.toggleSelection && (event.ctrlKey||event.metaKey||event.shiftKey)
                    ? editor.toggleSelection(record.id) : editor.select(record.id)}
                >
                  <span className="scene-object-glyph">
                    <StudioIcon name={record.assetId === 'agent' || record.type === 'agent' ? 'agent' : 'cube'} size={16} />
                  </span>
                  <span className="scene-object-copy">
                    <strong>{assetDisplayName(record.assetId || record.type,record.label)}</strong>
                    <small>{rowStatus(record.id)}</small>
                  </span>
                </button>
              ))}
            </div></>}

            {environmentCount > 0 ? (
              <>
                {groupHeading('environment','场景交互点',visibleEnvironmentInteractions.length,environmentCount,'scene-environment-list')}
                <div id="scene-environment-list" className="scene-object-list" data-source="environment" hidden={!groupIsOpen('environment')}>
                  {searching&&!shownEnvironmentRows.length?<div className="scene-empty">没有匹配的交互点</div>:null}
                  {shownEnvironmentRows.map(record=>(
                    <button
                      key={record.key}
                      type="button"
                      className={'scene-object-row'+(sceneRowIsSelected(record,selection)?' active':'')}
                      data-object-id={record.id}
                      data-scene-key={record.key}
                      data-source="environment"
                      aria-pressed={sceneRowIsSelected(record,selection)}
                      onClick={()=>selectEnvironmentInteraction(record.id)}
                    >
                      <span className="scene-object-glyph">✦</span>
                      <span className="scene-object-copy">
                        <strong>{record.label}</strong>
                        <small>{record.id}</small>
                      </span>
                    </button>
                  ))}
                  {visibleEnvironmentInteractions.length > 100 ? <div className="scene-empty">最多展示 100 项（保留已选中对象），请搜索定位其余交互点</div> : null}
                </div>
              </>
            ) : null}

            {authoringCount > 0 ? (
              <>
                {groupHeading('authoring','创作中的对象',authoringMatchCount,authoringCount,'scene-authoring-list')}
                <div id="scene-authoring-list" className="scene-object-list" data-source="authoring" hidden={!groupIsOpen('authoring')}>
                  {visibleAuthoringObjects.length === 0 ? (
                    <div className="scene-empty">没有匹配的创作对象</div>
                  ) : visibleAuthoringObjects.map((record:any)=>(
                    <div key={record.key} className="scene-authoring-branch" style={{paddingInlineStart:Math.min(record.depth,8)*12}}>
                    {record.hasChildren?<button className="scene-node-toggle" type="button"
                      aria-label={(collapsedNodes.has(record.key)&&!searching?'展开':'折叠')+record.label}
                      aria-expanded={searching||!collapsedNodes.has(record.key)} disabled={searching}
                      onClick={()=>toggle(setCollapsedNodes,record.key)}><StudioIcon name="chevron" size={13}/></button>:<span className="scene-node-spacer" aria-hidden="true"/>}
                    <button
                      type="button"
                      className={'scene-object-row' + (sceneRowIsSelected(record,selection) ? ' active' : '')}
                      data-object-id={record.id}
                      data-scene-key={record.key}
                      data-source={record.source}
                      aria-pressed={sceneRowIsSelected(record,selection)}
                      onClick={()=>selectAuthoringObject(record.id)}
                    >
                      <span className="scene-object-glyph">✦</span>
                      <span className="scene-object-copy">
                        <strong>{record.label}</strong>
                        {!lessonScene&&<small>{record.id}{record.contextOnly?' · 父节点':''}</small>}
                      </span>
                    </button>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </>
        ) : (
          <>
            <label className="scene-search scene-asset-search">
              <span className="sr-only">搜索资源</span>
              <input
                id="scene-asset-search"
                name="sceneAssetSearch"
                type="search"
                value={query}
                placeholder="搜索可用资源…"
                aria-label="搜索资源"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div className="scene-section-heading">
              <span>可用资源</span>
              <small>{visibleAssets.length} 个</small>
            </div>
            <div className="scene-asset-list">
              {visibleAssets.length === 0 ? (
                <div className="scene-empty">{assets.length ? '没有匹配的资源' : '暂无可用资源'}</div>
              ) : visibleAssets.map((asset) => (
                <article
                  key={asset.id}
                  className="scene-asset-row"
                  draggable
                  data-asset-id={asset.id}
                  onDragStart={(event) => startAssetDrag(event, asset.id)}
                  onDragEnd={() => placement.cancelDrag()}
                >
                  <span className="scene-asset-glyph"><StudioIcon name="cube" size={16} /></span>
                  <div className="scene-asset-copy">
                    <strong>{assetDisplayName(asset.id,asset.label)}</strong>
                    <small>{[asset.type, asset.source].filter(Boolean).join(' · ') || asset.id}</small>
                  </div>
                  <button type="button" title="放到视口中心" onClick={() => void placement.placeAtCenter(asset.id)}>＋</button>
                </article>
              ))}
            </div>
          </>
        )}
      </div>

      <footer className="scene-panel-footer"><button type="button" disabled={!selection} onClick={openInspect}>查看属性</button>
        <button type="button" onClick={openLibrary}><StudioIcon name="folder" size={15} />资源库</button>
        <button type="button" onClick={openCreate}><StudioIcon name="plus" size={15} />生成物体</button>
      </footer>
    </>
  );
}
