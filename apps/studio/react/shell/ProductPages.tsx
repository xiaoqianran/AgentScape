import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type FormEvent, type RefObject } from 'react';
import { ArtifactTrayView } from '../artifacts/ArtifactTray';
import { TaskPanelView } from '../agent/TaskPanelView';
import type { ProductPage } from '../state/studioStore';
import { useStudioStore } from '../state/studioStore';
import { guardAsync } from '../shared/guardAsync';
import { StudioIcon } from '../shared/StudioIcon';
import type { AssetPlacementTarget } from '../shared/PlaceAssetButton';
import type { ResourceLibraryViewState } from '../resources/ResourceLibraryView';

// Route-specific views load in parallel with Runtime startup, not in the
// shared shell bundle. The world canvas and controllers remain persistent.
const loadBuild=()=>import('../build/BuildWorkbench');
const loadAssets=()=>import('../resources/ResourceLibraryView');
const loadWorlds=()=>import('../worlds/WorldsPage');
const loadRuns=()=>import('../runs/RunsPanelView');
const BuildWorkbenchView=lazy(()=>loadBuild().then(m=>({default:m.BuildWorkbenchView})));
const ResourceLibraryView=lazy(()=>loadAssets().then(m=>({default:m.ResourceLibraryView})));
const WorldsPage=lazy(()=>loadWorlds().then(m=>({default:m.WorldsPage})));
const RunsPanelView=lazy(()=>loadRuns().then(m=>({default:m.RunsPanelView})));

type EnvironmentDefinition = {
  id:string;
  title:string;
  number?:string;
};

export function CommandBar({ taskPanel, inputRef, draft }: { taskPanel:any; inputRef:RefObject<HTMLInputElement|null>; draft:any }) {
  const [value,setValue] = useState('');
  const [bindSelection,setBindSelection] = useState(true);
  const selection=useStudioStore(state=>state.editor.selection);
  const state:any = useSyncExternalStore(taskPanel.subscribe,taskPanel.snapshot,taskPanel.snapshot);
  useEffect(()=>{
    if (!draft) return;
    setValue(draft.value || '');
    const frame = requestAnimationFrame(()=>inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  },[draft?.id,draft?.value,inputRef]);
  const submit = (event:FormEvent) => {
    event.preventDefault();
    const prompt = value.trim();
    if (!prompt || state.busy || !state.available) return;
    setValue('');
    const reference=bindSelection && Boolean(selection) ? `\n对象引用（只针对这个真实对象）：${JSON.stringify({source:selection?.source,id:selection?.id})}` : '';
    guardAsync('提交指令', () => taskPanel.submit(prompt+reference));
  };
  return (
    <form id="command" className="command-bar product-command-bar" autoComplete="off" onSubmit={submit}>
      <div className="command-caption"><StudioIcon name="create" size={14}/><span>创作指令</span></div>
      {selection ? <label className="task-object-reference"><input type="checkbox" checked={bindSelection} disabled={state.busy} onChange={event=>setBindSelection(event.target.checked)} />针对对象 <code title={selection.id}>{selection.id}</code></label> : null}
      <div className="command-field">
        <span className="command-prefix" aria-hidden="true"><StudioIcon name="agent" size={20}/></span>
        <input
          ref={inputRef}
          id="input"
          value={value}
          disabled={!state.available}
          readOnly={state.busy}
          onChange={(event)=>setValue(event.target.value)}
          placeholder={state.available ? "例如：拿起杯子，把它放到桌子上" : "请先在设置中连接智能体服务"}
          aria-label="智能体任务"
        />
      </div>
      <button id="send" aria-label={state.busy ? '执行中…' : '执行任务'} type="submit" disabled={!value.trim() || state.busy || !state.available}><span>{state.busy ? '执行中…' : '执行任务'}</span><StudioIcon name="arrow" size={16}/></button>
    </form>
  );
}

function LoadingPage({ label }: { label:string }) {
  return <div className="product-page-loading" role="status">{label} 正在连接当前 World Runtime…</div>;
}

function LoadingView({label}:{label:string}) {
  return <div className="product-page-loading" role="status">正在加载{label}界面…</div>;
}

export function ProductPages({
  activePage,
  bridgeState,
  environments,
  presentation,
  openBuiltinWorld,
  navigate,
  agentView,
  openAgentView,
  commandInputRef,
  placementWorldName
}: {
  activePage:ProductPage;
  bridgeState:any;
  environments:EnvironmentDefinition[];
  presentation:any;
  openBuiltinWorld:(id:string)=>Promise<unknown>;
  navigate:(page:ProductPage)=>void;
  agentView:'tasks'|'runs';
  openAgentView:(view:'tasks'|'runs')=>void;
  commandInputRef:RefObject<HTMLInputElement|null>;
  placementWorldName:string | null;
}) {
  const content = bridgeState.content;
  const agent = bridgeState.agent;
  const [libraryView,setLibraryView]=useState<ResourceLibraryViewState>({kind:'assets',query:''});
  const placementTarget:AssetPlacementTarget | undefined = content && placementWorldName ? {
    worldName:placementWorldName,
    start:(assetId,label)=>{
      if (!content.resourceLibrary.placement.armGroundPlacement(assetId,{label,worldName:placementWorldName})) return false;
      navigate('world');
      return true;
    }
  } : undefined;
  useEffect(()=>{
    const load=activePage==='build'?loadBuild:activePage==='assets'?loadAssets:
      activePage==='worlds'?loadWorlds:activePage==='agent'&&agentView==='runs'?loadRuns:null;
    // React.lazy will surface a real import failure through the normal rendering path.
    if(load)void load().catch(()=>{});
  },[activePage,agentView]);
  if (activePage === 'world') return null;

  return (
    <section className="product-page-layer" aria-label="AgentScape product page">
      {activePage === 'worlds' ? (
        <Suspense fallback={<LoadingView label="世界目录" />}><WorldsPage
          environments={environments}
          presentation={presentation}
          resources={content?.resourceLibrary?.resources || bridgeState.worldResources || null}
          authoring={bridgeState.authoring}
          codeProjects={bridgeState.codeProjects}
          openCodeEditor={bridgeState.codeProjects ? ()=>bridgeState.codeProjects.show() : undefined}
          beforeNavigate={content?.beforeNavigate}
          openBuiltinWorld={openBuiltinWorld}
          openGeneratedWorld={content?.resourceLibrary?.openGeneratedWorld}
          enterCurrentWorld={()=>navigate('world')}
          enterAuthoringEditor={()=>navigate('world')}
          openBuild={()=>navigate('build')}
          onCollectionChange={bridgeState.onWorldCollectionChange}
        /></Suspense>
      ) : null}
      {activePage === 'build' ? (
        <section className="product-page product-build-page" data-product-page="build">
          {content ? (
            <>
              <div className="product-feature-frame product-build-surface"><Suspense fallback={<LoadingView label="生成工作台" />}><BuildWorkbenchView {...content.buildWorkbench} placementTarget={placementTarget} /></Suspense></div>
              <div className="product-artifact-tray"><ArtifactTrayView {...content.artifactTray} /></div>
            </>
          ) : <LoadingPage label="Build" />}
        </section>
      ) : null}
      {activePage === 'assets' ? (
        <section className="product-page product-assets-page" data-product-page="assets">
          {content ? <div className="product-feature-frame product-assets-surface"><Suspense fallback={<LoadingView label="资源库" />}><ResourceLibraryView {...content.resourceLibrary} placementTarget={placementTarget} view={libraryView} onViewChange={setLibraryView} navigate={navigate} /></Suspense></div> : <LoadingPage label="Assets" />}
        </section>
      ) : null}
      {activePage === 'agent' ? (
        <section className="product-page product-agent-page" data-product-page="agent">
          <nav className="product-subnav" aria-label="Agent sections">
            <button type="button" aria-pressed={agentView === 'tasks'} onClick={()=>openAgentView('tasks')}>执行任务</button>
            <button type="button" aria-pressed={agentView === 'runs'} onClick={()=>openAgentView('runs')}>运行记录</button>
          </nav>
          <div className="product-feature-frame product-agent-surface">
            {agent ? (
              agentView === 'tasks'
                ? <TaskPanelView controller={agent.taskPanel} />
                : <Suspense fallback={<LoadingView label="执行记录" />}><RunsPanelView controller={agent.runsPanel} onStart={()=>openAgentView('tasks')} /></Suspense>
            ) : <LoadingPage label="Agent" />}
          </div>
          {agent && agentView === 'tasks' ? <CommandBar taskPanel={agent.taskPanel} inputRef={commandInputRef} draft={bridgeState.commandDraft} /> : null}
        </section>
      ) : null}
    </section>
  );
}
