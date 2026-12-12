import {projectCompatibility} from '../../code-project/ProjectCompatibility.js';
import {sourceBytes,encodeResource} from '../../../../application/native-scene/ProjectSize.js';
import { emptyCodeSubscribe } from './emptyCodeState';
import { listProjectLibraries } from '../../../../application/native-scene/ProjectLibraries.js';
import { readDroppedSources } from '../../code-project/readDroppedSources.js';
import { importGlbScene, importSourceFolder, importSourceZip, exportSourceFolder, sourceImportOperations } from '../../code-project/SourceFolder.js';
import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AffordanceActionPanel } from '../inspect/AffordanceActionPanel';
import { CodeWorldNavigation } from './CodeWorldNavigation';
import { PrefabPanel } from './PrefabPanel';
import { KeyframePanel } from './KeyframePanel';
import { StudioIcon } from '../shared/StudioIcon';

import { formFieldsForAction, initialActionFieldValues, actionArgumentsFromFields, parseActionJson, projectActionGroups, sampleProjectInspections } from './ProjectActionArguments.js';
import { ProjectBatchReview } from './ProjectBatchReview.js';
import { subscribeSceneRefresh } from '../../scene/SceneRefreshScheduler.js';

async function resourceBase64(file:File) {
  if (file.size > sourceBytes) throw new Error('单个资源文件最大 256 MiB');
  return encodeResource(new Uint8Array(await file.arrayBuffer()));
}

export function CodeProjectEditor({ controller, commandHost, visual = false, children }: { controller:any, commandHost?:HTMLElement|null, visual?:boolean, children?: React.ReactNode }) {
  const state:any = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
  const project:any = state.project;
  const report=useMemo(()=>project?projectCompatibility(project):null,[project]);
  const entry = project?.entry || 'main.js';
  const files:Record<string,string> = project ? {[entry]:project.source,...(project.files || {})} : {};
  const paths = Object.keys(files).sort((a,b)=>a===entry?-1:b===entry?1:a.localeCompare(b));
  const [activeFile,setActiveFile] = useState('main.js');
  const [source, setSource] = useState('');
  const [name, setName] = useState('');
  const [revision, setRevision] = useState(0);
  const [reloadId,setReloadId]=useState('');
  const [dirty, setDirty] = useState(false);
  const [fileQuery, setFileQuery] = useState('');
  const [moduleQuery,setModuleQuery] = useState('');
  const libraries = useMemo(()=>listProjectLibraries(),[]);
  const matchingPaths = paths.filter(path => path.toLowerCase().includes(fileQuery.trim().toLowerCase()));
  const [newFile, setNewFile] = useState('');
  const [newPath, setNewPath] = useState('');
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [resourceDelete, setResourceDelete] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState('');
  const [publishToken,setPublishToken]=useState('');
  const [working, setWorking] = useState(false);
  const projectInput = useRef<HTMLInputElement>(null);
  const glbInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const resourceInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (dirty) return;
    const path = Object.hasOwn(files,activeFile) ? activeFile : entry;
    if (path !== activeFile) setActiveFile(path);
    setSource(files[path] || '');
    setName(project?.name || '');
    setRevision(state.revision);
  }, [state.project,state.revision,activeFile,dirty]);

  const run = async (operation:()=>Promise<any>,success:string) => {
    setWorking(true);setError('');setMessage('');
    try {
      const value:any=await operation();
      const skipped=value?.diagnostics?.filter((item:any)=>item.code==='SEMANTIC_REVIEW_SKIPPED')||[];
      const notice=skipped.length?' · '+skipped.length+' 条语义修正未保存（'+skipped[0].reason+'）':'';
      setMessage(value?.commitStatus==='durability_unknown' ? '共享版本 v'+value.version+' 已提交，服务器尚未确认断电持久性。' : success+notice);
    }
    catch(cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(false); }
  };
  const apply = async () => {
    if (!dirty) return state.revision;
    const saved = activeFile === entry
      ? await controller.write({source,name,expectedRevision:revision})
      : await controller.editFile({action:'write',path:activeFile,content:source,name,expectedRevision:revision});
    setDirty(false);
    return saved.revision;
  };
  const openImported = async (imported:any)=>{
    if(controller.snapshot().projects.some((item:{id:string})=>item.id===imported.id)){
      if(imported.integrity){
        const {parseCodeProject}=await import('../../../../application/native-scene/CodeProject.js');
        imported=await parseCodeProject(imported);
        delete imported.integrity;
      }
      imported.id='world_'+crypto.randomUUID().replaceAll('-','');
      imported.name+='（导入副本）';
    }
    const result=await controller.write({create:true,project:imported,requiresExplicitRun:true});
    setActiveFile(imported.entry||'main.js');
    return result;
  };
  const editFile = async (action:string, opts:Record<string,unknown>={}) => {
    await apply();
    return controller.editFile({action,path:activeFile,expectedRevision:controller.snapshot().revision,...opts});
  };
  const switchFile = (path:string) => void run(async()=>{
    await apply();setActiveFile(path);setNewPath('');setDeleteArmed(false);
  },'');
  const busy = state.busy || working;
  const conflict=dirty && revision!==state.revision;
  const canRun=Boolean(project) && !busy && !conflict && (!state.approvalRequired || (!dirty && state.approval?.revision===state.revision));
  const canSave=Boolean(project) && !busy && !dirty && state.active && state.revision===state.runningRevision;
  const runWorld=()=>void run(async()=>{const isolated=controller.session?.scene.getLifecycleState?.()==='quarantined';
    if(isolated && !window.confirm('从最后保存点重新运行？未保存的运行状态和编辑可能丢失。'))return;
    const expectedRevision=isolated ? state.revision : await apply();
    await controller.run({expectedRevision,recoverFromCheckpoint:isolated});
    if(isolated)setDirty(false);},'代码世界运行中');
  const statusLabel=busy?'正在处理':conflict?'版本冲突':dirty?'未保存编辑':!state.active?'尚未运行':state.runningRevision!==state.revision?'等待重新运行':state.playback?.paused?'已暂停':'运行中';
  const statusTone=conflict?'error':dirty||busy||(state.active&&state.runningRevision!==state.revision)?'pending':state.active?'ready':'idle';
  const primaryActions = <div className="code-project-primary-actions">
          <button className="code-project-run" disabled={!canRun} onClick={runWorld}><StudioIcon name="arrow" size={15}/>{visual && !state.active ? '运行并开始编辑' : '运行代码世界'}</button>
          <button disabled={busy || !dirty || conflict} onClick={()=>void run(apply,'源码草稿已保存')}>保存源码草稿</button>
          <button disabled={!canSave} onClick={()=>void run(()=>controller.save(),'世界状态已保存到本机')}>保存世界状态</button>
        </div>;
  const errorText=error||state.error;
  return <div className="code-project-editor" aria-label="完整代码项目">
    <header className="code-project-commandbar">
      <div className="code-project-heading"><strong>{visual ? '场景属性' : '源码编辑'}</strong><span className="code-project-state" data-tone={statusTone}>{statusLabel}</span></div>
      {project ? <>
        {commandHost ? createPortal(primaryActions, commandHost) : primaryActions}
        {state.approvalRequired ? <button disabled={busy || conflict || (!dirty && state.approval?.revision===state.revision)} onClick={()=>void run(async()=>{await apply();await controller.approveCurrentRevision();},'已批准当前源码版本，请点击运行')}>审阅后批准本版本</button> : null}
        {!state.active ? <small className="code-project-trust-note">安全提醒：代码将在当前浏览器中直接运行，请留意陌生来源。</small> : null}
        <div className="code-project-revisions"><span>草稿 r{state.revision}</span><span>{state.active?'运行 r'+state.runningRevision:'尚未运行'}</span><span>{dirty?'未保存':'源码已保存'}</span></div>
        {conflict ? <p role="alert">AI 已更新项目。请复制保留本地编辑，再载入最新版本。</p> : null}
        {dirty ? <button className="code-project-discard" disabled={busy} onClick={()=>setDirty(false)}>放弃编辑并载入最新源码</button> : null}
      </> : null}
      <output role="status">{message}</output>
      {!state.active&&project?.source?.startsWith('// AgentScape adapter for ')&&
        <small className="code-project-note">已生成 {entry}，运行时使用此入口。修改原始入口会同步更新未手改的适配文件。</small>}
      {!state.active&&project&&report?.mode==='unadapted'&&
        <small className="code-project-note">未识别可直接运行的入口。请检查场景、相机、渲染器与事件生命周期，或导出 createProject(context)。含外部依赖的工程请先用 WorldCompiler 打包。</small>}
      {errorText ? <p role="alert" className="code-project-error">{errorText}</p> : null}
    </header>
    {visual && project ? children : null}
    <div className="code-project-body" hidden={visual && Boolean(project)}>
    <div className="code-drop-zone" onDragOver={event=>{
      if(event.dataTransfer.types.includes('Files'))event.preventDefault();
    }} onDrop={event=>{
      event.preventDefault();
      if(busy || conflict)return;
      const pending=readDroppedSources(event.dataTransfer);
      void run(async()=>{
        const dropped=await pending;
        if(!dropped.length)throw new Error('未找到可导入的文件');
        const archives=dropped.filter(({path})=>/\.zip$/i.test(path));
        if(archives.length){
          if(project || dropped.length!==1)throw new Error('请在空白代码世界中单独导入 ZIP 工程');
          await openImported(await importSourceZip(archives[0].file));
          return;
        }
        if(!project){
          if(dropped.length===1 && /\.glb$/i.test(dropped[0].path)){
            await openImported(await importGlbScene(dropped[0].file));
            return;
          }
          if(dropped.length===1 && dropped[0].path.endsWith('.json')){
            const document=JSON.parse(await dropped[0].file.text());
            if(document?.schema==='agentscape.code-project'){
              await openImported(document);
              return;
            }
          }
          const inputs=dropped.map(({path,file})=>({
            webkitRelativePath:'代码世界/'+path,size:file.size,type:file.type,
            text:()=>file.text(),arrayBuffer:()=>file.arrayBuffer()
          }));
          await openImported(await importSourceFolder(inputs));
        }else{
          const operations=await sourceImportOperations(dropped,project);
          const expectedRevision=await apply();
          await controller.commitBatch({operations,expectedRevision});
          const first=operations.find(item=>item.kind==='file');
          if(first)setActiveFile(first.path);
        }
      },'源码已关联到当前代码世界');
    }}>{project?'拖入源码或资源，添加到当前工程':'拖入源码、资源、工程目录或 ZIP，创建代码世界'}</div>
    <details className="code-project-section" open={!project}>
    <summary><StudioIcon name="folder" size={15}/>项目管理</summary>
    <div className="code-project-section-content">
    <div className="code-project-buttons">
      <button disabled={busy || state.active || dirty} onClick={()=>void run(()=>controller.write({create:true}), '已创建草稿')}>新建代码世界</button>
      <button disabled={busy || state.active || dirty} onClick={()=>projectInput.current?.click()}>导入项目 JSON / ZIP / HTML</button>
      <button disabled={busy || state.active || dirty} onClick={()=>glbInput.current?.click()}>打开 GLB 场景</button>
      <button disabled={busy || state.active || dirty} onClick={()=>folderInput.current?.click()}>打开源码目录</button>
      {project && <button disabled={busy || conflict} onClick={()=>void run(async()=>{
        await apply();
        const current=controller.snapshot().project;
        const bytes=await exportSourceFolder(current);
        const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/zip'}));
        const link=document.createElement('a');
        link.href=url;link.download=current.id+'-source.zip';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      },'源码目录已导出')}>导出源码 ZIP</button>}
    </div>
    <label>本机项目<select aria-label="本机代码项目" value={selected} onChange={e=>setSelected(e.target.value)}>
      <option value="">选择已保存项目</option>
      {state.projects.map((item:any)=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <button disabled={busy || state.active || dirty || !selected} onClick={()=>void run(()=>controller.load(selected), '项目已打开，点击运行')}>打开代码项目</button>
    </div></details>
    <details className="code-project-libraries">
      <summary>离线模块 · {libraries.length}</summary>
      <p>按需 import，项目保存运行状态时会保留依赖副本。请用 onDispose 登记自建资源。</p>
      <button disabled={busy || state.active || dirty} onClick={()=>void run(async()=>{
        const {default:source}=await import('../../../../examples/code-project/extension-orbit/main.js?raw');
        await controller.write({create:true,name:'轨迹与粒子 · Orbit',source});
      },'示例已创建，点击运行代码世界')}>新建轨迹与粒子示例</button>
      <input type="search" aria-label="筛选离线模块" placeholder="搜索模块路径" value={moduleQuery} onChange={e=>setModuleQuery(e.target.value)}/>
      <div style={{maxHeight:200,overflow:'auto'}}>
        {libraries.filter(({specifier})=>specifier.toLowerCase().includes(moduleQuery.trim().toLowerCase())).map(({specifier,version})=>
          <div key={specifier}><code style={{overflowWrap:'anywhere',userSelect:'all'}}>{specifier}</code> <small>{version}</small></div>)}
      </div>
    </details>
    {!project ? <div className="code-project-empty"><StudioIcon name="cube" size={28}/><strong>开始创作</strong><p>新建项目后即可修改模板并运行，或打开已保存的世界继续编辑。</p><small>代码在当前浏览器直接执行。请留意陌生来源的作品。</small></div> : null}
    {project ? <>
      {report && <details className="code-project-section">
        <summary>工程兼容性 · {report.mode==='html'?'网页预览':report.mode==='adapter'?'原生对象编辑':report.mode==='factory'?'工程接口':'需适配'} · {report.issues.length} 条提示</summary>
        <div className="code-project-section-content">
          {state.active&&!state.approvalRequired&&<label><input type="checkbox" checked={reloadId===project.id} onChange={e=>setReloadId(e.target.checked?project.id:'')}/> Ctrl+S 保存后热重载并恢复状态</label>}
          <small>静态检查已保存源码 · {report.modules.length} 个模块{report.gpu?' · WebGPU / TSL':''}</small>
          {report.issues.map((item:string,i:number)=><div key={i}>{item}</div>)}
          {report.assets.map((url:string)=><div key={url} style={{overflowWrap:'anywhere'}}>
            <code>{url}</code>
            <button disabled={busy||dirty||!!state.batchPreview} onClick={()=>void run(async()=>{
              const {localizePageAsset}=await import('../../code-project/PageDependencies.js');
              const operations=await localizePageAsset(project,url);
              await controller.previewBatch({operations,expectedRevision:state.revision});
            },'请检查资源及引用路径修改')}>下载并预览本地化</button>
          </div>)}
          {report.repairable && <button disabled={busy||dirty||!!state.batchPreview} onClick={()=>void run(async()=>{
            await controller.previewGeneratedChanges({operation:'preview_repair',expectedRevision:state.revision});
          },'请审阅导入路径修复')}>预览导入修复</button>}
          {(report.native||report.mode==='html') && <button disabled={!canSave||!!state.batchPreview} onClick={()=>void run(async()=>{
            await controller.previewGeneratedChanges({operation:'preview_visual',expectedRevision:state.revision});
          },'请审阅源码写回，编辑覆盖仍保留')}>预览写回 {report.native||'网页源码'}</button>}
        </div>
      </details>}
      <div className="code-project-files" aria-label="项目文件列表">
        <strong>工程文件 <small>{paths.length} 个</small></strong>
        <input type="search" aria-label="筛选工程文件" placeholder="按文件名或路径筛选" value={fileQuery} onChange={event=>setFileQuery(event.target.value)} />
        {matchingPaths.length===0 && <small role="status">没有匹配的工程文件</small>}
        {matchingPaths.map(path=><button key={path} type="button" className={activeFile===path?'selected':''}
          aria-current={activeFile===path?'page':undefined} disabled={busy} onClick={()=>switchFile(path)}>
          <span>{path}</span>{path===entry?<small>入口</small>:null}
        </button>)}
      </div>
      <label className="code-source-label"><span className="code-source-title">{activeFile}<small>{source.split('\n').length} 行</small></span>
        <div className="code-ide-buffer">
        <pre ref={gutter} aria-hidden="true">{source.split('\n').map((_,i)=>i+1).join('\n')}</pre>
        <textarea wrap="off" onScroll={e=>{if(gutter.current) gutter.current.scrollTop=e.currentTarget.scrollTop;}} aria-label={activeFile===entry?'世界源码':'文件内容 '+activeFile} spellCheck={false}
          value={source} disabled={busy} onChange={e=>{setSource(e.target.value);setDirty(true);}}
          onKeyDown={event=>{if(!(event.ctrlKey||event.metaKey))return;if(event.key.toLowerCase()==='s'){event.preventDefault();event.stopPropagation();if(dirty&&canRun&&state.active&&reloadId===project.id){runWorld();return;}if(!busy&&dirty&&!conflict)void run(apply,'源码草稿已保存');}else if(event.key==='Enter'){event.preventDefault();event.stopPropagation();if(canRun)runWorld();}}} />
        </div>
        <small className="code-source-shortcuts">Ctrl / ⌘ + S 保存 · Ctrl / ⌘ + Enter 运行</small>
      </label>
      <label>项目名称<input aria-label="代码项目名称" value={name} disabled={busy}
        onChange={e=>{setName(e.target.value);setDirty(true);}} /></label>
      <ProjectBatchReview controller={controller} preview={state.batchPreview || null} undo={state.undoBatch || null}
        revision={state.revision} busy={busy} dirty={dirty} onRun={run} />
      <details className="code-project-section code-project-file-management"><summary><StudioIcon name="plus" size={15}/>管理工程文件</summary><div className="code-project-section-content">
      <div className="code-project-file-tools">
        <label>新增文件路径<input aria-label="新增文件路径" placeholder="src/helper.js 或 shaders/effect.glsl"
          value={newFile} disabled={busy} onChange={e=>setNewFile(e.target.value)} /></label>
        <div className="code-project-buttons">
          <button disabled={busy || !newFile.trim()} onClick={()=>void run(async()=>{
            await apply();const path=newFile.trim();
            await controller.editFile({action:'create',path,content:'',expectedRevision:controller.snapshot().revision});
            setActiveFile(path);setNewFile('');
          },'已创建新文件')}>新增文件</button>
          <button disabled={busy} onClick={()=>codeInput.current?.click()}>导入代码文件</button>
        </div>
      </div>
      <div className="code-project-file-tools">
        <label>文件新路径<input aria-label="重命名文件路径" placeholder="例如 src/renamed.js" value={newPath}
          disabled={busy} onChange={e=>setNewPath(e.target.value)} /></label>
        <div className="code-project-buttons">
          <button disabled={busy || !newPath.trim()} onClick={()=>void run(async()=>{
            const path=newPath.trim();await editFile('rename',{newPath:path});
            setActiveFile(path);setNewPath('');setDeleteArmed(false);
          },'文件已重命名')}>重命名文件</button>
          <button disabled={busy || activeFile===entry} onClick={()=> {
            if (!deleteArmed) {setDeleteArmed(true);return;}
            void run(async()=>{await editFile('delete');setActiveFile(entry);setDeleteArmed(false);},'文件已删除');
          }}>{deleteArmed?'确认删除文件':'删除文件'}</button>
        </div>
      </div>
      </div></details>
      <details className="code-project-section"><summary><StudioIcon name="image" size={15}/>资源文件 <small>{Object.keys(project.resources || {}).length} 个</small></summary><div className="code-project-section-content">
      <div className="code-project-resources">
        <strong>资源文件 <small>{Object.keys(project.resources || {}).length} 个</small></strong>
        {Object.entries(project.resources || {}).map(([path,value]:[string,any])=><div key={path}>
          <span>{path} <small>{value.mime}</small></span>
          <button disabled={busy} onClick={()=>{
            if (resourceDelete !== path) {setResourceDelete(path);return;}
            void run(async()=>{await apply();await controller.editResource({action:'delete',path,expectedRevision:controller.snapshot().revision});setResourceDelete('');},'资源已删除');
          }}>{resourceDelete===path?'确认删除':'删除'}</button>
        </div>)}
        <button disabled={busy} onClick={()=>resourceInput.current?.click()}>导入图片或资源</button>
      </div>
      </div></details>
      <details className="code-project-section"><summary><StudioIcon name="settings" size={15}/>时间控制与导出</summary><div className="code-project-section-content">
      <div className="code-project-buttons">
        <button disabled={!canSave}
          onClick={()=>void run(async()=>{
            const saved=await controller.save();
            const url=URL.createObjectURL(new Blob([JSON.stringify(saved.value)],{type:'application/json'}));
            const link=document.createElement('a');link.href=url;link.download=saved.value.id+'.json';link.click();
            setTimeout(()=>URL.revokeObjectURL(url),1000);
          },'完整代码项目已导出')}>导出代码项目</button>
      </div>
      {state.active&&state.playback ? <div className="code-project-file-tools" aria-label="项目时间控制">
        <strong>{state.playback.paused?'世界已暂停':'世界时间运行中'}</strong>
        <div className="code-project-buttons">
          <button type="button" disabled={busy||state.revision!==state.runningRevision}
            onClick={()=>void run(()=>controller.timeline({expectedRevision:state.revision,expectedRuntimeId:state.runtimeId,
              command:state.playback.paused?'resume':'pause'}),state.playback.paused?'世界时间已恢复':'世界时间已暂停')}>
            {state.playback.paused?'恢复世界时间':'暂停世界时间'}
          </button>
          <button type="button" disabled={busy||!state.playback.paused||state.revision!==state.runningRevision}
            onClick={()=>void run(()=>controller.timeline({expectedRevision:state.revision,expectedRuntimeId:state.runtimeId,command:'step',steps:1}),'已推进一个固定时间步')}>单步推进</button>
        </div>
        {state.playback.paused?<small>项目时间 {Number(state.playback.elapsedSeconds).toFixed(3)} 秒 · 仿真 tick {state.playback.simulation.tick}。恢复时间后再执行动态动作。</small>:null}
      </div>:null}
      </div></details>
      <details className="code-project-section"><summary>共享世界发布</summary><div className="code-project-section-content">
      <div className="code-project-file-tools" aria-label="共享世界发布">
        <label>共享发布授权令牌<input type="password" aria-label="共享发布授权令牌"
          placeholder="由服务端管理员配置，不会写入世界源码"
          value={publishToken} onChange={event=>setPublishToken(event.target.value)} autoComplete="off" /></label>
        <button type="button" disabled={busy || !publishToken.trim() || dirty ||
            !state.active || state.revision!==state.runningRevision}
          onClick={()=>void run(()=>controller.publishShared({token:publishToken}),
            '代码、资源和可视化编辑已发布至共享 WorldRepository')}>
          发布 / 更新共享世界
        </button>
        {project?.id ? <a href={'/studio/?page=worlds&collection=shared&history='+encodeURIComponent(project.id)}
          target="_blank" rel="noopener noreferrer">在新标签页查看共享版本历史</a> : null}
        <small>发布明确向所有能访问此 Studio 服务器的浏览器提供源码与场景数据。
          更新必须持有之前的共享版本号；版本冲突时不会覆盖其他浏览器的修改。
          不会把发布令牌保存到项目或本地存储。共享来源的 JavaScript 需要手动运行。</small>
      </div>
      </div></details>
      <details className="code-project-section"><summary>执行安全与开发说明</summary><div className="code-project-section-content">
      <p className="code-project-note">安全提醒：完整 JavaScript 在当前浏览器上下文直接执行，未隔离，可能访问当前站点数据或发起网络请求。请留意陌生来源。默认仅提醒，不额外限制 API，也不要求人工审批。{state.approvalRequired ? (state.approval?.revision===state.revision ? ' 审批策略已启用 · 已批准 SHA-256 '+state.approval.digest : ' 审批策略已启用 · 当前版本尚未批准') : ' 未启用审批策略。'}</p>
      <p className="code-project-note">JS / TS 可以使用相对 import；Shader/WGSL/TXT 作为文本导入，JSON 作为对象导入。模型、贴图、音频等资源使用 resource('相对路径')。npm 依赖仍需预打包。</p>
      </div></details>
    </> : null}
    </div>
    <footer className="code-project-footer"><button disabled={busy || dirty} onClick={()=>void run(()=>controller.close(),'已返回内置世界')}>保存并返回内置世界</button></footer>
    <input hidden ref={projectInput} type="file" accept=".html,.json,.zip,application/json,application/zip" onChange={event=>{
      const input=event.target.files?.[0];event.target.value='';
      if(input) void run(async()=>openImported(/\.html$/i.test(input.name)?await importSourceFolder([{webkitRelativePath:'page/index.html',size:input.size,arrayBuffer:()=>input.arrayBuffer(),text:()=>input.text()}]):/\.zip$/i.test(input.name)?await importSourceZip(input):JSON.parse(await input.text())),'代码项目已导入，点击运行');
    }} />
    <input hidden type="file" ref={glbInput} accept=".glb,model/gltf-binary" onChange={event=>{
      const file=event.target.files?.[0];event.target.value='';
      if(file)void run(async()=>openImported(await importGlbScene(file)),'已打开 GLB 场景，点击运行后可扫描物品');
    }}/>
    <input hidden type="file" multiple ref={node=>{folderInput.current=node;node?.setAttribute('webkitdirectory','');}} onChange={event=>{
      const inputs=Array.from(event.target.files || []);event.target.value='';
      if(inputs.length) void run(async()=>{
        const imported=await importSourceFolder(inputs);
        return openImported(imported);
      },'源码目录已打开');
    }} />
    <input hidden ref={codeInput} type="file" multiple accept=".js,.mjs,.ts,.glsl,.vert,.frag,.wgsl,.json,.txt" onChange={event=>{
      const inputs=[...(event.target.files || [])];event.target.value='';
      if(inputs.length) void run(async()=>{
        await apply();
        const operations=await Promise.all(inputs.map(async input=>({
          kind:'file',action:'create',path:input.webkitRelativePath || input.name,content:await input.text()
        })));
        await controller.commitBatch({operations,expectedRevision:controller.snapshot().revision});
        setActiveFile(inputs[inputs.length-1].webkitRelativePath || inputs[inputs.length-1].name);
      },'代码文件已导入');
    }} />
    <input hidden ref={resourceInput} type="file" multiple disabled={busy} onChange={event=>{
      const inputs=[...(event.target.files || [])];event.target.value='';
      if(inputs.length) void run(async()=>{
        await apply();
        const operations=await Promise.all(inputs.map(async input=>({
          kind:'resource',action:'add',path:input.name,mime:input.type || 'application/octet-stream',
          base64:await resourceBase64(input)
        })));
        await controller.commitBatch({operations,expectedRevision:controller.snapshot().revision});
      },'资源文件已导入');
    }} />
  </div>;
}

function ProjectAction({ controller, entity, action, refresh, disabled, actor, acquire }:any) {
  const fields = formFieldsForAction(action.parameters);
  const [values, setValues] = useState<Record<string,string>>(() => initialActionFieldValues(fields || []));
  const [rawArgs, setRawArgs] = useState('{}');
  const [advanced, setAdvanced] = useState(false);
  const [result, setResult] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<string|null>(null);
  const activeScene=useRef<any>(null);
  const renderedSession=controller.session;
  const invoke = async () => {
    if(busy||disabled||!action.available)return;
    const release=acquire?.();if(!release)return;
    setBusy(true); setResult(''); setStatus('正在执行');
    try {
      const args = fields && !advanced ? actionArgumentsFromFields(fields,values) : parseActionJson(rawArgs);
      if(!renderedSession||controller.session!==renderedSession||controller.snapshot().busy||controller.snapshot().playback?.paused)
        throw new Error('当前世界已切换或不可执行，请重新观察。');
      const api = renderedSession.scene;
      if(api.getLifecycleState?.()!=='ready')throw new Error('世界正在执行其他操作，请稍后重试。');
      const live=api.inspect(entity.id,actor?{actor}:{}).capabilities.find((item:any)=>item.id===action.id&&item.executor==='project-action'&&item.source===action.source&&item.name===action.name&&item.partName===action.partName);
      if(!live?.available||JSON.stringify(live.parameters)!==JSON.stringify(action.parameters))throw new Error('动作已变更或不可用，请重新观察。');
      activeScene.current=api;
      const job = api.interact({action:'invoke',target:entity.id,name:live.name,source:live.source,partName:live.partName,...(actor?{actor}:{}),args});
      setJobId(job.id);
      const terminal = await api.waitJob(job.id);
      setResult(JSON.stringify(terminal.result,null,2));
      setStatus(terminal.status==='succeeded'
        ? terminal.result?.verification?.status==='verified' ? '已验证' : '已执行（未验证）'
        : terminal.status==='cancelled' ? '已取消' : '执行失败');
      if(controller.session?.scene===api)refresh();
    } catch(error) {
      setStatus('执行失败'); setResult(error instanceof Error ? error.message : String(error));
    } finally { release();setBusy(false); setJobId(null); }
  };
  const useJson = !fields || advanced;
  return <details className="code-project-action">
    <summary>{action.name} · {action.verification==='project-defined'?'项目验证':'未配置验证'} <span className={'code-action-availability '+(action.available?'is-ready':'')}>{action.available?'可执行':'暂不可用'}</span></summary>
    {action.description ? <p>{action.description}</p> : null}
    {!action.available&&action.reason?<small className="affordance-reason">{action.reason}</small>:null}
    {!useJson ? <div className="code-project-action-fields">
      {fields.length===0 ? <small>无需填写参数</small> : fields.map(field=><label key={field.name}>
        <span>动作参数 {field.name}{field.required ? ' *' : ''}</span>
        {field.values || field.type==='boolean'
          ? <select aria-label={'动作参数 '+field.name} value={values[field.name] ?? ''}
              onChange={event=>setValues(current=>({...current,[field.name]:event.target.value}))}>
              <option value="">请选择</option>
              {(field.values || [true,false]).map((value:any)=><option key={String(value)} value={String(value)}>{String(value)}</option>)}
            </select>
          : <input aria-label={'动作参数 '+field.name} type={field.type==='number'||field.type==='integer'?'number':'text'}
              step={field.type==='integer'?'1':'any'} min={field.minimum} max={field.maximum}
              value={values[field.name] ?? ''}
              onChange={event=>setValues(current=>({...current,[field.name]:event.target.value}))} />}
        {field.description ? <small>{field.description}</small> : null}
      </label>)}
    </div> : <label>动作参数 JSON
      <textarea aria-label={entity.id+'.'+action.name+' 参数'} value={rawArgs} onChange={event=>setRawArgs(event.target.value)} />
    </label>}
    <div className="code-project-action-buttons">
      {fields ? <button type="button" disabled={busy} onClick={()=>{
        if (!advanced) {
          try { setRawArgs(JSON.stringify(actionArgumentsFromFields(fields,values),null,2)); } catch { setRawArgs('{}'); }
        }
        setAdvanced(!advanced);
      }}>{advanced?'返回参数表单':'高级 JSON'}</button> : <small>复杂参数请使用 JSON</small>}
      <button type="button" disabled={busy || disabled || !action.available} onClick={()=>void invoke()}>执行 {action.name}</button>
      {jobId ? <button type="button" onClick={()=>{
        try { activeScene.current?.cancelJob(jobId); setStatus('正在取消'); }
        catch(error) { setResult(error instanceof Error ? error.message : String(error)); }
      }}>取消执行</button> : null}
    </div>
    {status ? <output role="status">{status}</output> : null}
    {result ? <details className="code-project-action-result"><summary>执行详情</summary><pre>{result}</pre></details> : null}
  </details>;
}

function ProjectInteractionDirectory({controller,groups,actor,refresh,disabled,acquire,onSelect,query,setQuery,setPage,visible,live,pageCount,currentPage}:any){
  return <section className="code-interaction-directory" aria-label="世界动态交互">
    <div className="code-world-section-title"><h4>世界交互</h4><span>{groups.reduce((n:number,g:any)=>n+g.actions.length,0)} 个动作</span></div>
    <p className="code-interaction-hint">由当前世界实时公开的行为生成，无需为每个作品手写操作面板。</p>
    {groups.length>1?<label>查找对象或动作<input type="search" aria-label="搜索世界动作" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label>:null}
    {!groups.length?<p className="muted-copy">当前世界没有注册自定义动作。</p>:!visible.length?<p className="muted-copy">没有匹配的动作。</p>:null}
    {visible.map((group:any)=>{
      const inspection=live[group.id];
      const actions=Object.hasOwn(live,group.id)?(inspection?.capabilities||[]).filter((a:any)=>a.executor==='project-action'&&a.source==='project'):group.actions;
      if(!actions.length)return null;
      return <div className="code-interaction-group" data-project-action-target={group.id} key={group.id}>
        <div className="code-interaction-group-heading"><strong>{group.label}</strong><button type="button" disabled={disabled} onClick={()=>onSelect(group.id)}>查看对象</button></div>
        {group.description?<small>{group.description}</small>:null}
        {actions.map((action:any)=><ProjectAction key={action.id+':'+JSON.stringify(action.parameters)} controller={controller} entity={group} action={action} refresh={refresh} disabled={disabled} actor={actor} acquire={acquire}/>)}
      </div>;
    })}
    {pageCount>1?<div className="code-project-action-buttons"><button type="button" disabled={disabled||currentPage===0} onClick={()=>setPage(currentPage-1)}>上一页</button><small>{currentPage+1} / {pageCount}</small><button type="button" disabled={disabled||currentPage===pageCount-1} onClick={()=>setPage(currentPage+1)}>下一页</button></div>:null}
  </section>;
}

type TargetSummary={id:string;label:string;source:string};
const targetSummaries=(view:any):TargetSummary[]=>{
  const entries=new Map<string,TargetSummary>();
  for(const item of view.project?.entities||[])entries.set(item.id,{id:item.id,label:item.label||item.id,source:item.physics?'原生物理':'项目'});
  for(const item of view.objects||[])entries.set(item.id,{id:item.id,label:item.label||item.id,source:'托管资产'});
  for(const item of view.nativeEditables?.objects||[])if(!entries.has(item.id))entries.set(item.id,{id:item.id,label:item.label||item.id,source:'可编辑对象'});
  return [...entries.values()];
};
const positionText=(position:any)=>Array.isArray(position)?position.map((n:number)=>Number(n.toFixed(3))).join(', '):'—';
function PhysicsSummary({inspection}:{inspection:any}){
  const physics=inspection?.physics;
  if(!physics)return null;
  const state=physics.state||physics;
  const body=physics.currentBody||state.body||'—';
  const position=physics.position||inspection.position;
  return <section className="code-world-physics" aria-label="实时物理状态">
    <div className="code-world-section-title"><h4>实时物理状态</h4><span>{state.registered?'已注册':'未注册'}</span></div>
    <dl>
      <dt>刚体</dt><dd>{body}</dd>
      <dt>质量</dt><dd>{state.mass==null?'—':Number(state.mass.toFixed(3))+' kg'}</dd>
      <dt>碰撞体</dt><dd>{state.colliderCount??0}</dd>
      <dt>世界位置</dt><dd>{positionText(position)}</dd>
      {state.heldById?<><dt>持有者</dt><dd>{state.heldById}</dd></>:null}
    </dl>
    {(physics.joints||[]).map((joint:any)=><div key={joint.partName} className="code-world-joint">
      <strong>{joint.partName} <small>{joint.type==='revolute'?'旋转':'滑动'}</small></strong>
      <div>当前位置 <b>{joint.coordinate==null?'—':Number(joint.coordinate.toFixed(3))}</b> {joint.type==='revolute'?'rad':'m'}</div>
      <small>限位 {joint.limits?.join(' ～ ')} · 马达目标 {joint.motorTarget==null?'—':Number(joint.motorTarget.toFixed(3))}</small>
    </div>)}
    <small>来自真实物理状态；观察本身不构成动作成功证明。</small>
  </section>;
}

export function CodeProjectActions({controller,selected,onSelect}:{controller:any;selected:string;onSelect:(id:string)=>void}){
  const state:any=useSyncExternalStore(controller.subscribe,controller.snapshot,controller.snapshot);
  const session=controller.session;
  const [targets,setTargets]=useState<TargetSummary[]>([]);
  const [groups,setGroups]=useState<any[]>([]);
  const [customPending,setCustomPending]=useState(false);
  const customLock=useRef(false);
  const acquireAction=()=>{
    if(customLock.current)return null;
    customLock.current=true;setCustomPending(true);
    return ()=>{customLock.current=false;setCustomPending(false);};
  };
  const [query,setQuery]=useState('');
  const [page,setPage]=useState(0);
  const [sampled,setSampled]=useState<{session:any;actor:string|null;inspections:Record<string,any>}|null>(null);
  const matches=useMemo(()=>groups.filter((group:any)=>[group.id,group.label,group.description,...group.actions.flatMap((action:any)=>[action.name,action.description])].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())),[groups,query]);
  const pageSize=8,pageCount=Math.max(1,Math.ceil(matches.length/pageSize)),currentPage=Math.min(page,pageCount-1);
  const visible=useMemo(()=>matches.slice(currentPage*pageSize,(currentPage+1)*pageSize),[matches,currentPage]);
  const [actors,setActors]=useState<{agents:{id:string}[];selected:string|null}>({agents:[],selected:null});
  const [history,setHistory]=useState({canUndo:false,canRedo:false,undo:0,redo:0});
  const [error,setError]=useState('');
  const [historyBusy,setHistoryBusy]=useState(false);
  const [historyFeedback,setHistoryFeedback]=useState('');
  const commands=controller.interactionCommands;
  const target=targets.find(item=>item.id===selected)||null;
  const actor=actors.selected;
  const live:Record<string,any>=sampled&&sampled.session===session&&sampled.actor===actor?sampled.inspections:{};
  const inspection=live[selected];
  const refresh=()=>{
    if(!session||controller.session!==session)return;
    try{
      const view=session.scene.editorView();
      setTargets(targetSummaries(view));setGroups(projectActionGroups(view));setActors(view.actors);setHistory(view.history);setError('');
    }catch(cause){setError(cause instanceof Error?cause.message:String(cause));}
  };
  useEffect(()=>{
    setTargets([]);setGroups([]);setSampled(null);setActors({agents:[],selected:null});setHistory({canUndo:false,canRedo:false,undo:0,redo:0});setHistoryFeedback('');
    if(!session)return;
    refresh();
    const stop=subscribeSceneRefresh(session.world.events,[
      'entity.registered','entity.removed','entity.phase-changed','object.spawned','object.removed',
      'native.edit.registered','native.edit.unregistered','project.capabilities.changed','project.action.completed','project.machine.changed',
      'scene.actor.selected','history.changed','scene.restored','locomotion.arrived','locomotion.blocked','studio.scene.action.changed'
    ],refresh);
    return stop;
  },[session,commands]);
  useEffect(()=>{
    if(!targets.some(item=>item.id===selected)){const next=targets[0]?.id||'';if(next!==selected)onSelect(next);}
  },[targets,selected,onSelect]);
  useEffect(()=>{
    if(!session)return;
    const ids=[selected,...visible.map(group=>group.id)].filter(Boolean);
    if(!ids.length)return;
    const sample=()=>{
      if(controller.session!==session)return;
      setSampled({session,actor,inspections:sampleProjectInspections(session.scene,ids,actor)});
    };
    sample();
    const timer=setInterval(sample,500);
    return ()=>clearInterval(timer);
  },[session,selected,actor,visible,controller]);
  const queueState=useSyncExternalStore(useMemo(()=>commands?(listener:()=>void)=>commands.subscribe(listener):emptyCodeSubscribe,[commands]),
    useMemo(()=>commands?()=>commands.state:()=>null,[commands]),()=>null);
  const anyBusy=Boolean(state.busy||historyBusy||customPending||queueState?.pending);
  const actionsDisabled=Boolean(state.playback?.paused);
  const performHistory=async(operation:'undo'|'redo')=>{
    if(!session||anyBusy)return;
    setHistoryBusy(true);setError('');setHistoryFeedback('');
    try{
      const result=await session.scene.history({operation,expectedRevision:session.scene.getRevision()});
      setHistoryFeedback(result.value?.applied?(operation==='undo'?'已撤销':'已重做'):'无可用历史记录');refresh();
    }catch(cause){setError(cause instanceof Error?cause.message:String(cause));}
    finally{setHistoryBusy(false);}
  };
  const current=inspection?.id===target?.id?inspection:null;
  const capabilities=current?.capabilities||[];
  const physical=capabilities.filter((c:any)=>['interaction','world-action'].includes(c.executor)).map((c:any)=>({
    action:c.name,source:c.source,execution:c.executor,partName:c.partName,available:c.available,canApproach:c.canApproach,reason:c.reason,verification:c.verification,parameters:c.parameters
  }));
  return <div className="code-project-actions" aria-label="代码世界物理检查器">
    <h3>对象与交互</h3>
    {!session||!commands?<p>运行项目后，注册的对象和动作会显示在这里。</p>:<>
      <ProjectInteractionDirectory controller={controller} groups={groups} actor={actor} refresh={refresh} disabled={anyBusy||actionsDisabled} acquire={acquireAction} onSelect={onSelect} query={query} setQuery={setQuery} setPage={setPage} visible={visible} live={live} pageCount={pageCount} currentPage={currentPage}/>
      <label className="code-world-target">场景对象
        <select aria-label="交互对象" value={selected} disabled={anyBusy} onChange={event=>onSelect(event.target.value)}>
          <option value="">请选择对象</option>
          {targets.map(item=><option key={item.id} value={item.id}>{item.label} · {item.source}</option>)}
        </select>
      </label>
      {target?<div className="code-world-target-header"><strong>{target.label}</strong><small>{target.id} · {target.source}</small></div>:null}
      {current?<PhysicsSummary inspection={current}/>:null}
      {actionsDisabled?<p className="affordance-reason" role="note">模拟已暂停，恢复世界时间后才能执行物理操作。</p>:null}
      <section aria-label="物理交互" className="code-world-physical-actions">
        <h4>物理交互</h4>
        <AffordanceActionPanel key={selected} targetId={selected||'$none'} actor={actor}
          affordances={current?{source:current.physics?.source==='native-physics'?'native-physics':current.source,label:current.label||selected,
            evidenceKind:current.evidenceKind||'unverified',physicsVerified:false,actions:physical}:null}
          commands={commands} log={()=>{}} disabled={actionsDisabled||(anyBusy&&!commands.isActionPending(selected))}/>
      </section>
      <PrefabPanel commands={commands} selectedId={selected} disabled={anyBusy||actionsDisabled}/>
      <KeyframePanel commands={commands} selectedId={selected} disabled={anyBusy}/>
      <CodeWorldNavigation session={session} actor={actor} commands={commands} refresh={refresh} disabled={actionsDisabled||(anyBusy&&!commands.isActionPending(actor||''))}/>
      <section className="code-world-history" aria-label="共享历史">
        <h4>共享历史</h4>
        <div className="code-project-action-buttons">
          <button type="button" aria-label="撤销最近操作" disabled={anyBusy||!history.canUndo} onClick={()=>void performHistory('undo')}>撤销 · {history.undo}</button>
          <button type="button" aria-label="重做最近操作" disabled={anyBusy||!history.canRedo} onClick={()=>void performHistory('redo')}>重做 · {history.redo}</button>
        </div>
        {historyFeedback?<output role="status">{historyFeedback}</output>:null}
      </section>
      {current?<details open={!current.physics}><summary>实时状态</summary><pre>{JSON.stringify(current.state,null,2)}</pre></details>:target?<p className="muted-copy">当前对象未注册可执行能力。</p>:null}
    </>}
    {error?<p role="alert">{error}</p>:null}
  </div>;
}
