import { ScenePresentationEditor, CreativeViewOverlay } from './ScenePresentationEditor';
import { FirstWorldLesson } from './FirstWorldLesson';
import { SelectionActionDock } from './SelectionActionDock';
import { PortalPanel } from './PortalPanel';
import { PrefabPanel } from './PrefabPanel';
import { KeyframePanel } from './KeyframePanel';
import { NpcPanel } from './NpcPanel';
import { StudioMcpConnection } from './StudioMcpConnection';
import { StudioIcon } from '../shared/StudioIcon';
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { WORLD_EDITOR_UTILITIES } from '../../navigation/StudioNavigation.js';
import { ArtifactTrayView } from '../artifacts/ArtifactTray';
import { AuthoringPromotionView } from '../authoring/AuthoringPromotionView';
import { ObjectInspectorView } from '../inspect/ObjectInspector';
import { SceneExplorerView } from '../scene/SceneExplorer';
import { useStudioStore } from '../state/studioStore';
import { TaskPanelView } from '../agent/TaskPanelView';
import { CommandBar } from '../shell/ProductPages';
import { emptyCodeSubscribe, emptyCodeSnapshot } from './emptyCodeState';
import { guardAsync } from '../shared/guardAsync';
import './CodeProjectWorkbench.css';
import './CodeWorldVisualEditor.css';
const CodeProjectEditor=lazy(()=>import('./CodeProjectWorkbench').then(module=>({default:module.CodeProjectEditor})));
const CodeProjectActions=lazy(()=>import('./CodeProjectWorkbench').then(module=>({default:module.CodeProjectActions})));
const CodeWorldVisualEditor=lazy(()=>import('./CodeWorldVisualEditor').then(module=>({default:module.CodeWorldVisualEditor})));

function AuthoringMenu({ controller }: { controller:any }) {
  const state:any = useSyncExternalStore(controller.subscribe,controller.snapshot,controller.snapshot);
  const authoringActive = state.status?.active === true;
  const activeId = authoringActive ? state.status?.id || '' : '';
  const [selection,setSelection] = useState({activeId,id:activeId});
  // Reset the manual pick in the same render as an active draft change.
  if (selection.activeId!==activeId) setSelection({activeId,id:activeId});
  const selected = selection.activeId===activeId ? selection.id : activeId;
  // The committed record can be visible before the asynchronous index refresh.
  const worlds = activeId && !state.worlds.some((item:any)=>item.id===activeId)
    ? [{id:activeId,name:state.status.name},...state.worlds] : state.worlds;
  const statusLabel = authoringActive
    ? `${state.status?.name==='Untitled World'?'未命名草稿':state.status?.name || '未命名草稿'}${!state.status?.id ? ' · 尚未保存' : state.status?.dirty ? ' · 有未保存更改' : ' · 已保存'}`
    : '当前世界 · 未启用创作草稿';
  return (
    <>
      <div className="toolbar-menu-label">创作世界</div>
      <select id="authoring-world-select" className="world-select" aria-label="创作世界存档" value={selected} onChange={(event)=>setSelection({activeId,id:event.target.value})}>
        <option value="">选择创作世界…</option>
        {worlds.map((item:any)=><option key={item.id} value={item.id}>{item.name || item.id}</option>)}
      </select>
      <button id="authoring-new" type="button" onClick={()=>guardAsync('新建草稿', () => controller.createNew())}>新建草稿</button>
      <button id="authoring-open" disabled={!selected} type="button" onClick={()=>guardAsync('打开草稿', () => controller.open(selected))}>打开草稿</button>
      <button id="authoring-save" disabled={!authoringActive} type="button" onClick={()=>guardAsync('保存草稿', () => controller.save())}>保存草稿</button>
      <button id="authoring-save-as" disabled={!authoringActive} type="button" onClick={()=>guardAsync('草稿另存为', () => controller.saveAs())}>草稿另存为</button>
      <span id="authoring-save-status" className="toolbar-menu-status">{statusLabel}</span>
      {state.fileError ? <span className="toolbar-menu-status" role="alert">{state.fileError}</span> : null}
      {authoringActive ? <AuthoringPromotionView state={state} controller={controller} /> : null}
    </>
  );
}

function RuntimeCopies({controls}:{controls:any}) {
  const [copies,setCopies]=useState<any>(null);
  const refresh=async()=>setCopies(await controls.listCopies());
  return <details onToggle={e=>{if(e.currentTarget.open) void guardAsync('读取冲突副本',refresh);}}>
    <summary>本世界的存档副本</summary>
    {copies && [{id:copies.base,name:'主存档'},...copies.rows].map(row=><div key={row.id}>
      <button disabled={row.id===copies.active} onClick={()=>guardAsync('打开存档',async()=>{await controls.openCopy(row.id);await refresh();})}>{row.name}</button>
      {row.id!==copies.base && <button onClick={()=>guardAsync('重命名副本',async()=>{
        const name=window.prompt('副本名称',row.name);
        if(name?.trim()){await controls.renameCopy(row.id,name,row.version);await refresh();}
      })}>重命名</button>}
    </div>)}
  </details>;
}

type CanvasPoint={x:number;y:number;selection:{id:string;source:string}|null};

function CanvasContextMenu({controls,inspect}:{controls:any;inspect:()=>void}) {
  const [point,setPoint]=useState<CanvasPoint|null>(null);
  const menu=useRef<HTMLDivElement>(null);
  const selection=useStudioStore(state=>state.editor.selection);
  const state:any=useSyncExternalStore(controls.subscribe,controls.snapshot,controls.snapshot);
  useEffect(()=>controls.onContext?.(setPoint),[controls]);
  useEffect(()=>{
    if(!point)return;
    const close=()=>setPoint(null);
    const outside=(event:PointerEvent)=>{if(!menu.current?.contains(event.target as Node))close();};
    const key=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();close();}
    };
    const el=menu.current;
    if(el){
      el.style.left=Math.max(6,Math.min(point.x,innerWidth-el.offsetWidth-6))+'px';
      el.style.top=Math.max(6,Math.min(point.y,innerHeight-el.offsetHeight-6))+'px';
      el.querySelector<HTMLButtonElement>('button:enabled')?.focus({preventScroll:true});
    }
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('keydown',key,true);
    window.addEventListener('resize',close);
    window.addEventListener('blur',close);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('keydown',key,true);
      window.removeEventListener('resize',close);
      window.removeEventListener('blur',close);
    };
  },[point]);
  if(!point || state.creativeView || point.selection?.id!==selection?.id || point.selection?.source!==selection?.source)return null;
  return <div ref={menu} className="canvas-context" role="group" aria-label="画布快捷操作"
    onContextMenu={e=>e.preventDefault()} onClick={()=>setPoint(null)}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setPoint(null);}}>
    <strong>{selection?.ids?'已选 '+selection.ids.length+' 个对象':selection?.id || '场景'}</strong>
    {selection && !selection.ids && <button type="button" onClick={inspect}>查看属性</button>}
    {selection?.source==='runtime' && !selection.hidden && !selection.locked && <>
      <button type="button" onClick={()=>controls.focusSelection()}>聚焦 <kbd>F</kbd></button>
      {!selection.ids && <><button type="button" onClick={()=>controls.setMode('translate')}>移动 <kbd>W</kbd></button>
      <button type="button" onClick={()=>controls.setMode('rotate')}>旋转 <kbd>E</kbd></button></>}
      <button type="button" onClick={()=>guardAsync('复制对象',()=>controls.duplicate())}>{selection.ids?'批量复制':'复制对象'}</button>
    </>}
    <button type="button" disabled={!state.history?.canUndo} onClick={()=>guardAsync('撤销',()=>controls.undo())}>撤销</button>
    <button type="button" disabled={!state.history?.canRedo} onClick={()=>guardAsync('重做',()=>controls.redo())}>重做</button>
  </div>;
}

function SceneSaveFeedback({controls}:{controls:any}) {
  const state:any=useSyncExternalStore(controls.subscribe,controls.snapshot,controls.snapshot);
  const label=state.saveFeedback || '';
  return <span role="status" className="scene-save-feedback" data-warning={/失败|受保护/.test(label)}
    title="仅指运行时场景，创作草稿请在保存与文件中查看">{label}</span>;
}

function ConnectedSceneToolbar({ controls, authoring }: { controls:any; authoring:any }) {
  const state:any = useSyncExternalStore(controls.subscribe,controls.snapshot,controls.snapshot);
  const importRef = useRef<HTMLInputElement|null>(null);
  const {originalOnly,portable,budget}=controls.exportOptions();
  const worldImportRef = useRef<HTMLInputElement|null>(null);
  const selection = useStudioStore(state=>state.editor.selection);
  const interactionMode=useStudioStore(state=>state.editor.interactionMode);
  const setInteractionMode=useStudioStore(state=>state.setInteractionMode);
  const exploring=interactionMode!=='edit';
  const editHint=selection?.hidden?'请先显示对象':selection?.locked?'请先解锁对象':exploring?'请切换到编辑模式':state.creativeView?'请切换到自由视角':'';
  const objectHint=editHint || (selection?.source!=='runtime'?'请先选中可编辑的场景对象':'');
  const worldFirst=useStudioStore(state=>Boolean(state.view.worldPresentation?.worldFirst));
  return (
    <div className="editor-toolbar" aria-label="场景编辑工具">
      <div role="group" aria-label="世界交互模式">
        <button type="button" aria-pressed={exploring} title={worldFirst ? '进入第一/第三人称漫游' : '此世界不提供第一人称漫游，仅可查看'} onClick={()=>setInteractionMode('explore')}><StudioIcon name="compass" size={15}/>{worldFirst ? '探索' : '只读'}</button>
        <button type="button" aria-pressed={!exploring} onClick={()=>setInteractionMode('edit')}><StudioIcon name="cursor" size={15}/>编辑</button>
      </div>
      <div className="tool-cluster" role="group" aria-label="编辑历史">
      <button id="undo" title="撤销 (Ctrl+Z)" aria-label="撤销" type="button" disabled={exploring || !state.history?.canUndo} onClick={()=>guardAsync('撤销', () => controls.undo())}><StudioIcon name="undo" /></button>
      <button id="redo" title="重做 (Ctrl+Shift+Z)" aria-label="重做" type="button" disabled={exploring || !state.history?.canRedo} onClick={()=>guardAsync('重做', () => controls.redo())}><StudioIcon name="redo" /></button>
      </div>
      <div className="tool-cluster" role="group" aria-label="对象变换">
      <button disabled={Boolean(editHint)} title={editHint || '移动 (W)'} aria-label="移动 W" aria-pressed={Boolean(selection?.ids)||state.mode==='translate'} data-mode="translate" className={selection?.ids || state.mode === 'translate' ? 'active' : ''} type="button" onClick={()=>controls.setMode('translate')}><StudioIcon name="move" size={16} /><span>移动</span> <kbd>W</kbd></button>
      <button disabled={Boolean(editHint||selection?.ids)} title={editHint || (selection?.ids?'多选仅支持整体移动':'旋转 (E)')} aria-label="旋转 E" aria-pressed={!selection?.ids&&state.mode==='rotate'} data-mode="rotate" className={!selection?.ids&&state.mode === 'rotate' ? 'active' : ''} type="button" onClick={()=>controls.setMode('rotate')}><StudioIcon name="rotate" size={16} /><span>旋转</span> <kbd>E</kbd></button>
      </div>
      <div className="tool-cluster" role="group" aria-label="对象操作">
      <button id="duplicate" title={objectHint || '复制'} aria-label="复制" disabled={Boolean(objectHint)} type="button" onClick={()=>guardAsync('复制对象', () => controls.duplicate())}><StudioIcon name="copy" size={16}/><span>复制</span></button>
      <button id="delete" title={objectHint || '删除'} aria-label="删除" className="danger" disabled={Boolean(objectHint)} type="button" onClick={()=>guardAsync('删除对象', () => controls.deleteSelected())}><StudioIcon name="trash" size={16}/><span>删除</span></button>
      </div>
      <ScenePresentationEditor controls={controls} state={state} />
      <label className="render-scale" title="仅影响当前视口像素，不影响物理或导出分辨率">画质 <select aria-label="视口渲染比例" value={state.renderScale??1} onChange={e=>controls.setRenderScale(Number(e.target.value))}>{[...new Set([.5,.75,1,1.25,1.5,2,state.renderScale??1])].sort((a,b)=>a-b).map(scale=><option key={scale} value={scale}>{scale===1?'原生 100%':`${Math.round(scale*100)}%`}</option>)}</select></label>
      <details className="toolbar-more scene-menu">
        <summary><StudioIcon name="folder" size={15}/>保存与文件 <span aria-hidden="true">⌄</span></summary>
        <div className="toolbar-menu">
          {authoring ? <AuthoringMenu controller={authoring} /> : null}
          <div className="toolbar-menu-label">运行时场景</div>
          <button id="save-scene" type="button" onClick={()=>guardAsync('保存本机场景', () => controls.saveScene())}>保存到本机</button>
          <RuntimeCopies controls={controls} />
          <button id="load-scene" type="button" onClick={()=>guardAsync('加载本机存档', () => controls.loadScene())}>加载本机存档</button>
          {originalOnly
            ? <button id="export-scene" type="button" onClick={()=>controls.exportScene('original')}>下载本机原始存档</button>
            : <>
                {portable && <button id="export-scene" type="button" disabled={budget?.canSaveByCount===false}
                  onClick={()=>controls.exportScene('archive')}>导出 .scape（含资源）</button>}
                {portable && <button id="export-scene-json" type="button" disabled={budget?.canSaveByCount===false}
                  onClick={()=>controls.exportScene('project')}>导出项目 JSON（兼容旧版）</button>}
                {portable&&budget&&<small className="toolbar-menu-status">
                  便携存档资源数 {budget.resourceCount}/{budget.resourceLimit}，资源总大小上限 {budget.resourceBytesLimit/1048576} MiB（实际大小保存时检查）。
                  {budget.canSaveByCount===false&&' 已超资源数量上限，请导出世界包。'}
                </small>}
                <button id={portable?'export-scene-snapshot':'export-scene'} type="button" onClick={()=>controls.exportScene('snapshot')}>导出运行快照 JSON（不含资源）</button>
              </>}
          <button id="export-world-package" title="大型世界与分块资源" type="button" onClick={()=>guardAsync('导出世界包', () => controls.exportWorldPackage())}>导出世界包</button>
          <button id="import-scene" type="button" onClick={()=>importRef.current?.click()}>导入场景（.scape / JSON）</button>
          <button id="import-world-package" type="button" onClick={()=>worldImportRef.current?.click()}>导入世界包</button>
          {state.fileStatus ? <span id="scene-file-status" className="toolbar-menu-status" role="status">{state.fileStatus}</span> : null}
          <button id="reset-world" className="danger" type="button" disabled={state.resetBusy} onClick={()=>guardAsync('重置世界', () => controls.resetWorld())}>
            {state.resetBusy ? '正在重置…' : state.resetWorldArmed ? '确认重置' : '重置世界'}
          </button>
        </div>
      </details>
      <details className="toolbar-more debug-overlay-menu">
        <summary><StudioIcon name="settings" size={15}/>调试图层</summary>
        <div className="toolbar-menu debug-layer-menu" id="debug-layer-menu" />
      </details>
      <input
        ref={worldImportRef}
        id="import-world-package-file"
        type="file"
        accept=".asworld,application/octet-stream"
        hidden
        onChange={(event)=>{
          const file=event.target.files?.[0];
          if(file)guardAsync('导入世界包', () => controls.importWorldPackage(file));
          event.target.value='';
        }}
      />
      <input
        ref={importRef}
        id="import-scene-file"
        type="file"
        accept="application/json,.json,.scape,application/zip"
        hidden
        onChange={(event)=>{
          const file=event.target.files?.[0];
          if (file) guardAsync('导入场景', () => controls.importScene(file));
          event.target.value='';
        }}
      />
    </div>
  );
}

function SceneToolbar({ bridgeState }: { bridgeState:any }) {
  if (!bridgeState.sceneControls) {
    return <div className="editor-toolbar" aria-label="场景编辑工具" aria-busy="true"><span>场景工具启动中…</span><div id="debug-layer-menu" /></div>;
  }
  return <ConnectedSceneToolbar controls={bridgeState.sceneControls} authoring={bridgeState.authoring} />;
}

function PanelDivider({side,width,resize,codeMax=width}:{
  side:'left'|'right'|'code'; width:number; codeMax?:number; resize:(value:number)=>void;
}) {
  const left=side==='left', code=side==='code';
  const min=code?300:left?208:280, max=code?codeMax:left?340:410;
  const initial=code?0:left?244:320;
  const start=useRef({x:0,width});
  const adjust=(value:number)=>resize(Math.max(min,Math.min(max,Math.round(value))));
  return <div role="separator" className={'panel-divider divider-'+side}
    aria-label={code?'调整代码工作区宽度':left?'调整场景面板宽度':'调整属性面板宽度'} aria-orientation="vertical"
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} tabIndex={0}
    title="拖动调整宽度，双击恢复默认"
    onPointerDown={event=>{
      if(event.button!==0)return;
      start.current={x:event.clientX,width:code?window.innerWidth-event.currentTarget.getBoundingClientRect().left-4:width};
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event=>{
      if(!event.currentTarget.hasPointerCapture(event.pointerId))return;
      const delta=event.clientX-start.current.x;
      if(code){
        // Preview the split without reallocating WebGL buffers for every pointer event.
        const next=Math.min(max,Math.max(min,start.current.width-delta));
        event.currentTarget.style.transform='translateX('+(start.current.width-next)+'px)';
      }else adjust(start.current.width+delta*(left?1:-1));
    }}
    onPointerUp={event=>{
      if(code && event.currentTarget.hasPointerCapture(event.pointerId)){
        event.currentTarget.style.transform='';
        if(event.clientX!==start.current.x)adjust(start.current.width+start.current.x-event.clientX);
      }
    }}
    onLostPointerCapture={event=>{event.currentTarget.style.transform='';}}
    onDoubleClick={()=>resize(initial)}
    onKeyDown={event=>{
      if(!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(event.key))return;
      event.preventDefault();
      event.stopPropagation();
      if(event.key==='Enter')resize(initial);
      else if(event.key==='Home')resize(min);
      else if(event.key==='End')resize(max);
      else adjust(width+((event.key==='ArrowRight')===left?12:-12));
    }}/>;
}

export function WorldEditorWorkspace({
  bridgeState,
  presentation,
  active,
  notifyLayout
}: {
  bridgeState:any;
  presentation:any;
  active:boolean;
  notifyLayout:()=>void;
}) {
  const projects=bridgeState.codeProjects;
  const projectState:any=useSyncExternalStore(projects?.subscribe || emptyCodeSubscribe, projects?.snapshot || emptyCodeSnapshot, projects?.snapshot || emptyCodeSnapshot);
  const interactionMode=useStudioStore(state=>state.editor.interactionMode);
  const contextOpen = useStudioStore((state)=>state.layout.contextOpen);
  const contextFloating = useStudioStore((state)=>state.layout.contextFloating);
  const contextView = useStudioStore((state)=>state.layout.activeContextView);
  const sceneCollapsed = useStudioStore((state)=>state.layout.sceneCollapsed);
  const setSceneCollapsed=useStudioStore(state=>state.setSceneCollapsed);
  const selection = useStudioStore((state)=>state.editor.selection);
  const openView = useStudioStore((state)=>state.openView);
  const closeContext = useStudioStore((state)=>state.closeContext);
  const content = bridgeState.content;
  // Do not mount scene subscriptions and asset previews for a cold non-world
  // entry. Preserve their local state after the editor has actually been used.
  const [worldVisited,setWorldVisited]=useState(active);
  useEffect(()=>{if(active)setWorldVisited(true);},[active]);
  const mountWorldContent=active || worldVisited;
  const drafts=bridgeState.authoring;
  const draft:any=useSyncExternalStore(drafts?.subscribe||emptyCodeSubscribe,drafts?.snapshot||emptyCodeSnapshot,drafts?.snapshot||emptyCodeSnapshot);
  const lessonScene=Boolean(!projectState.visible&&draft.status?.active&&content?.sceneExplorer.authoring?.get?.('academy-island'));
  const commandInputRef=useRef<HTMLInputElement|null>(null);
  const [commandHost,setCommandHost]=useState<HTMLDivElement|null>(null);
  const [codeMode,setCodeMode]=useState<'code'|'visual'>('code');
  const [wideEditor,setWideEditor]=useState(true);
  const [customWidth,setCustomWidth]=useState(0);
  const [windowWidth,setWindowWidth]=useState(()=>globalThis.window?.innerWidth??1280);
  useEffect(()=>{
    const syncWidth=()=>setWindowWidth(window.innerWidth);
    window.addEventListener('resize',syncWidth);
    return ()=>window.removeEventListener('resize',syncWidth);
  },[]);
  const presetWidth=wideEditor?Math.min(640,Math.round(windowWidth*.39)):Math.min(390,Math.round(windowWidth*.29));
  const [codeSelection,setCodeSelection]=useState('');
  const [sceneWidth,setSceneWidth]=useState(244);
  const [panelWidth,setPanelWidth]=useState(320);
  const reserved=contextOpen && !contextFloating ? (windowWidth>=1120?panelWidth:300) : 0;
  const codeMax=Math.max(300,windowWidth-reserved-400);
  const codeWidth=Math.max(300,Math.min(customWidth||presetWidth,codeMax));
  useEffect(()=>{
    const frame=requestAnimationFrame(()=>notifyLayout());
    return ()=>cancelAnimationFrame(frame);
  },[sceneWidth,panelWidth,projectState.visible?codeWidth:0,notifyLayout]);
  useEffect(()=>setCodeSelection(''),[projectState.runtimeId]);

  const commitLayoutChange = (change:()=>void) => {
    flushSync(change);
    notifyLayout();
  };

  const chooseUtility = (view:'inspect') => {
    commitLayoutChange(()=>{
      if (contextOpen && contextView===view) closeContext();
      else openView(view);
    });
  };

  return (
    <section className={'world-editor-workspace' + (active ? ' is-active' : ' is-background') + (projectState.visible ? ' code-project-mode' + (codeMode==='visual'?' code-project-visual':'') + (wideEditor ? ' code-project-wide' : '') : '')} style={{'--code-width':codeWidth+'px','--scene-width':sceneWidth+'px','--panel-width':panelWidth+'px'} as React.CSSProperties} aria-label="World Editor" aria-hidden={!active}>
      <section className="workspace">
        {projectState.visible && !sceneCollapsed && <PanelDivider side="code" codeMax={codeMax} width={codeWidth} resize={value=>{setCustomWidth(value);if(!value)setWideEditor(true);}}/>}
        {!projectState.visible && !sceneCollapsed && <PanelDivider side="left" width={sceneWidth} resize={setSceneWidth}/>}
        {!projectState.visible && contextOpen && <PanelDivider side="right" width={panelWidth} resize={setPanelWidth}/>}
        <aside className="scene-panel" aria-hidden={sceneCollapsed}>
          {projectState.visible ? <>
            <div className="code-world-source-host">
              <Suspense fallback={<span role="status">正在打开代码编辑器…</span>}><CodeProjectEditor controller={projects} commandHost={commandHost} visual={codeMode==='visual'}>
                {codeMode==='visual' && projectState.active ? <CodeWorldVisualEditor controller={projects} selected={codeSelection} onSelect={setCodeSelection} /> : null}
              </CodeProjectEditor></Suspense>
            </div>
          </> : mountWorldContent && content ? <SceneExplorerView {...content.sceneExplorer} lessonScene={lessonScene} displayTitle={presentation.title} /> : null}
        </aside>
        {projectState.visible ? <div className="editor-toolbar code-world-toolbar" aria-label="代码世界项目栏">
          <strong title={projectState.project?.name}>{projectState.project?.name || '代码世界'}</strong>
          <div className="code-world-mode-tabs" role="group" aria-label="代码世界编辑方式">
              <button type="button" aria-pressed={codeMode==='code'} onClick={()=>{setCodeMode('code');if(sceneCollapsed)commitLayoutChange(()=>setSceneCollapsed(false));}}>源码</button>
              <button type="button" aria-pressed={codeMode==='visual'} onClick={()=>{setCodeMode('visual');if(sceneCollapsed)commitLayoutChange(()=>setSceneCollapsed(false));}}>场景编辑</button>
              <button type="button" className="code-world-width" aria-label={wideEditor?'恢复源码区域宽度':'扩大源码区域'} aria-pressed={wideEditor} title={wideEditor?'恢复源码区域宽度':'扩大源码区域'} onClick={()=>{setCustomWidth(0);setWideEditor(value=>!value);}}><StudioIcon name="expand" size={15}/></button>
            </div>
          <div ref={setCommandHost} className="code-world-commands" />
          {projectState.active ? <button type="button" aria-label="打开世界交互面板" onClick={()=>commitLayoutChange(()=>openView('inspect'))}>世界交互</button> : null}
        </div> : <SceneToolbar bridgeState={bridgeState} />}
        {active && !projectState.visible && interactionMode==='edit' && bridgeState.sceneControls &&
          <CanvasContextMenu controls={bridgeState.sceneControls} inspect={()=>commitLayoutChange(()=>openView('inspect'))}/>}
        <div id="viewport" className="viewport">
          {lessonScene && <FirstWorldLesson active={active} controller={drafts} scene={content.sceneExplorer} commands={content.inspector.commands} status={draft.status}/>}
          {active && bridgeState.sceneControls && !projectState.visible ? <CreativeViewOverlay controls={bridgeState.sceneControls}/> : null}
          {active && content && !projectState.active ? <SelectionActionDock controls={interactionMode==='edit'?bridgeState.sceneControls:null} {...content.inspector} openInspect={()=>commitLayoutChange(()=>openView('inspect'))} /> : null}

        </div>

        <aside className={'panel'+(contextView==='task'?' task-mode-panel':'')} data-view={contextView} aria-label="上下文面板">
          <div className="inspector-chrome">
            <button id="world-inspect-mode" type="button" aria-pressed={contextView==='inspect'} onClick={()=>openView('inspect')}>对象属性</button>
            <button id="world-task-mode" type="button" aria-pressed={contextView==='task'} onClick={()=>openView('world-task')}>任务过程</button>
            <button type="button" aria-label="关闭上下文面板" onClick={()=>commitLayoutChange(closeContext)}><StudioIcon name="close" size={17} /></button>
          </div>
          {active && contextOpen && <div className="world-task-content" hidden={contextView!=='task'}>
            {bridgeState.agent ? <><TaskPanelView controller={bridgeState.agent.taskPanel} /><CommandBar taskPanel={bridgeState.agent.taskPanel} inputRef={commandInputRef} draft={bridgeState.commandDraft} /></> : <p role="status">任务面板启动中…</p>}
          </div>}
          {contextView==='inspect' && <section className="inspector">
            {active && contextOpen && projectState.visible ? <Suspense fallback={null}><CodeProjectActions key={projectState.runtimeId||'idle'} controller={projects} selected={codeSelection} onSelect={setCodeSelection} /></Suspense> : active && contextOpen && content ? <><ObjectInspectorView key={selection?.source+':'+selection?.id} {...content.inspector} materialController={bridgeState.liveBridge} /><section className="inspector-world-tools" aria-label="世界工具"><h3>世界工具</h3><PortalPanel commands={content.inspector.commands}/><PrefabPanel commands={content.inspector.commands} selectedId={selection?.source==='runtime'?selection.id:null}/><KeyframePanel commands={content.inspector.commands} selectedId={selection?.source==='runtime'?selection.id:null}/><NpcPanel commands={content.inspector.commands} selectedId={selection?.source==='runtime'?selection.id:null}/></section></> : null}
          </section>}
        </aside>
        <div className="editor-statusbar"><span>{projectState.active ? projectState.project?.name : presentation.title}</span><span>{projectState.active ? '预览 r'+projectState.runningRevision+(projectState.revision!==projectState.runningRevision?' · 草稿 r'+projectState.revision:'') : selection?.ids ? '已选中 '+selection.ids.length+' 个对象' : selection ? '已选中 '+selection.id : interactionMode==='edit' ? '左键拖动旋转　右键拖动平移　右击菜单　滚轮缩放' : '点击「编辑」即可放置和移动物体'}</span>
          {!projectState.visible && bridgeState.sceneControls && <SceneSaveFeedback controls={bridgeState.sceneControls}/>}
          {!projectState.visible && interactionMode==='edit' && <details className="scene-key-guide">
            <summary>快捷键</summary>
            <div>
              <strong>场景编辑</strong>
              <span>多选 <kbd>Ctrl / ⌘ + 单击</kbd></span>
              <span>框选 <kbd>Shift + 拖动</kbd></span>
              <span>聚焦 <kbd>F</kbd></span>
              <span>移动 <kbd>W</kbd></span><span>旋转 <kbd>E</kbd></span>
              <span>撤销 <kbd>Ctrl / ⌘ + Z</kbd></span>
              <span>重做 <kbd>Ctrl / ⌘ + Shift + Z</kbd></span>
              <span>删除选中对象 <kbd>Delete</kbd></span>
            </div>
          </details>}
        </div>
      </section>

      <div className="artifact-tray-host world-artifact-tray">{mountWorldContent && content && !projectState.active ? <ArtifactTrayView {...content.artifactTray} /> : null}</div>

      <nav className="utility-rail" aria-label="World Editor utilities">
        {projects ? <button type="button" onClick={()=>{projects.show();commitLayoutChange(()=>{setSceneCollapsed(false);openView('inspect');});}}>代码世界</button> : null}
        {bridgeState.liveBridge ? <StudioMcpConnection controller={bridgeState.liveBridge} /> : null}
        <button id="open-world-task" type="button" aria-pressed={contextOpen && contextView==='task'} onClick={()=>commitLayoutChange(()=>openView('world-task'))}>任务</button>
        {WORLD_EDITOR_UTILITIES.map(({ view,label })=>{
          const selected = contextOpen && view === 'inspect';
          const hasSelection = view === 'inspect' && Boolean(selection);
          return (
            <button
              key={view}
              type="button"
              data-dock-view={view}
              data-dock-group="utility"
              className={hasSelection ? 'has-selection' : ''}
              aria-pressed={selected}
              title={label}
              onClick={()=>chooseUtility(view as 'inspect')}
            >
              <span>{label}</span>
            </button>
          );
        })}
        {bridgeState.dockActions.length && !projectState.active ? <span className="utility-rail-divider" aria-hidden="true" /> : null}
        {(projectState.active ? [] : bridgeState.dockActions).map((action:any)=>(
          <button
            key={action.id}
            id={action.id}
            type="button"
            className={['dock-extension',action.className].filter(Boolean).join(' ')}
            title={action.title || action.label}
            onClick={action.onClick}
          >
            <span>{action.label}</span>
          </button>
        ))}
      </nav>
    </section>
  );
}
