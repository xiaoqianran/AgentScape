import {createStudioSubscriptions} from './StudioSubscriptions.js';
import { bootstrapWorld } from '../../../modules/agent/bootstrapWorld.js';
import { findProjectEnvironment } from '../../../modules/world/content/environments.js';
import {environmentProviderOf} from '../../../modules/world/runtime/WorldResources.js';
import { createSceneFacade } from '../../../application/scene/SceneFacade.js';
import { exportSceneGLB } from '../../../application/world-authoring/SceneGLBExport.js';
import { exportWorldFile, importWorldFile, exportSceneArchiveFile } from './WorldFileUI.js';

export function bindSceneControls({
  world,
  scene = null,
  editor,
  sceneStore,
  worldSession = null,
  tools = null,
  environmentDefinition = null,
  getEnvironmentDefinition = null,
  log = () => {},
  setTaskState = () => {}
}) {
  const sceneFacade = scene || createSceneFacade(world);
  const assertWorldIdle = () => {
    if (!world.mutationOwner && !world.history?.pending && !world.history?.suspended) return;
    const error = new Error('World mutation already in progress');
    error.code = 'WORLD_MUTATION_BUSY';
    throw error;
  };
  const currentEnvironmentDefinition=()=>worldSession?.current || getEnvironmentDefinition?.() || environmentDefinition || { id:'environment', bootstrap:{} };
  const {subscribe,emit:notify,clear}=createStudioSubscriptions();
  const disposers = [];
  let resetWorldArmed=false;
  let resetWorldTimer=null;
  let resetBusy=false;
  if(editor.organization){
    const stop=world.events.on('editor.preferenceFailed',()=>log('浏览器无法保存个人偏好，本次设置仅在当前页面生效','error'));
    if(typeof stop==='function')disposers.push(stop);
    editor.organization.sceneKey=()=>sceneStore?.key;
    editor.organization.restore();
  }
  let mode='translate';
  let fileStatus='';
  const autosave=worldSession?.autosave;
  let saveFeedback=autosave?.state==='dirty'?'待保存':'';
  let history=world.history.status();

  const snapshot=()=>Object.freeze({ snap:editor.organization?.snap, renderScale:world.rendering?.pixelRatioScale??1, mode, history, resetWorldArmed, resetBusy, fileStatus, saveFeedback:sceneStore?.key && autosave?.blockedKey===sceneStore.key
    ? '存档受保护' : saveFeedback, presentation:world.presentation?.snapshot()??null, creativeView:Boolean(world.rendering?.creativeView),lightingStatus:world.rendering?.lightingStatus??"none" });
  let viewSnapshot=snapshot();
  const emit=()=>{
    viewSnapshot=snapshot();
    notify();
  };
  const getSnapshot=()=>viewSnapshot;

  const updateHistoryButtons=(status=world.history.status())=>{
    history=status;
    emit();
  };
  if (autosave) {
    const feedback = {
      'scene.autosave.pending':()=> '待保存',
      'scene.autosave.failed':()=> '本机保存失败',
      'scene.autosave.retry-exhausted':()=> '保存失败，请导出备份',
      'scene.autosaved':()=> autosave.savedVersion < autosave.editVersion ? '待保存'
        : autosave.lastReceipt?.status==='conflict-copy-saved' ? '已保存到副本' : '已保存到本机',
      'scene.restored':()=> autosave.state==='dirty'?'待保存':''
    };
    for (const [event,label] of Object.entries(feedback)) {
      const stop=world.events.on(event,()=>{
        saveFeedback=label();
        emit();
      });
      if(typeof stop==='function')disposers.push(stop);
    }
  }
  const stopHistory=world.events.on('history.changed',updateHistoryButtons);
  if (typeof stopHistory === 'function') disposers.push(stopHistory);

  const stopPresentation=world.events.on('scene.presentation.changed',emit);
  if(typeof stopPresentation==='function')disposers.push(stopPresentation);
  const stopLighting=world.events.on('renderer.environment-status',emit);
  if(typeof stopLighting==='function')disposers.push(stopLighting);

  const setPresentation=async(presentation,expected)=>{
    if(editor.interactionMode!=='edit')throw new Error('EDIT_MODE_REQUIRED');
    assertWorldIdle();
    if(JSON.stringify(world.presentation?.snapshot()??null)!==expected)throw new Error('REVISION_CONFLICT');
    const result=await sceneFacade.apply({operations:[{type:'setPresentation',presentation}]});
    if(result.status!=='succeeded')throw new Error(result.diagnostics?.[0]?.message||'PRESENTATION_EDIT_FAILED');
    emit();
    return result;
  };
  const cameraFromView=()=>{
    const pose=world.rendering?.cameraState?.();
    const camera=world.rendering?.viewport?.()?.camera;
    if(!pose||!camera)throw new Error('CAMERA_UNAVAILABLE');
    return {...pose,name:'Camera',fov:camera.fov,aspect:16/9,near:camera.near,far:camera.far};
  };
  const setCreativeView=enabled=>{
    world.rendering?.setCreativeView(enabled);
    emit();
  };
  const captureStill=async(longEdge,{managedOnly=false}={})=>{
    assertWorldIdle();
    const result=await world.rendering.captureStill(longEdge,{excludedRoot:managedOnly?world.environment?.root:undefined});
    downloadBlob('agentscape-'+result.width+'x'+result.height+'.png',result.blob);
    return '已导出 '+result.width+' × '+result.height+' PNG';
  };
  const exportGLB=async(objectIds)=>{
    assertWorldIdle();
    const {bytes,summary}=await exportSceneGLB(world,objectIds?{objectIds}:{});
    downloadBlob('agentscape-scene.glb',new Blob([bytes],{type:'model/gltf-binary'}));
    return '已导出 '+summary.meshes+' 个网格 · '+summary.cameras+' 相机 · '+summary.lights+' 灯光。'+summary.warnings.join(' ');
  };

  const setMode=(next)=>{
    if (editor.interactionMode === 'explore') return;
    if (!['translate','rotate'].includes(next)) return;
    if(editor.selection?.ids && next==='rotate')return;
    mode=next;
    editor.setMode(next);
    emit();
  };

  const resetWorld=async()=>{
    if (!resetWorldArmed) {
      resetWorldArmed=true;
      emit();
      resetWorldTimer=setTimeout(()=>{
        resetWorldArmed=false;
        resetWorldTimer=null;
        emit();
      },3000);
      return { status:'confirm-required' };
    }
    if (resetWorldTimer != null) clearTimeout(resetWorldTimer);
    resetWorldTimer=null;
    resetWorldArmed=false;
    resetBusy=true;
    emit();
    try {
      assertWorldIdle();
      editor.select(null);
      if (worldSession?.reset) await worldSession.reset();
      else {
        sceneStore.clear();
        await world.clearObjects();
        await bootstrapWorld(tools,currentEnvironmentDefinition().bootstrap || {});
        world.history.clear();
      }
      setTaskState('ready','世界已重置','已恢复当前世界初始状态。');
      log(`世界已重置 · ${world.queries.listObjects().length} 个对象`,'result');
      return { status:'world-reset' };
    } catch (error) {
      setTaskState('error','重置失败',error.message);
      log(`重置错误：${error.message}`,'error');
      return { status:'error', error };
    } finally {
      resetBusy=false;
      emit();
    }
  };

  const saveScene=async()=>{
    assertWorldIdle();
    if(worldSession?.autosave?.blockedKey===sceneStore.key && sceneStore.key) throw new Error("WORLD_SESSION_RESTORE_FAILED");
    const scene=worldSession?.autosave ? await worldSession.autosave.flush() : world.serialize({ name:'AgentScape World' });
    if(!scene) throw new Error('WORLD_SAVE_UNAVAILABLE');
    if(!worldSession?.autosave) await sceneStore.save(scene);
    const receipt=worldSession?.autosave?.lastReceipt;
    fileStatus=receipt?.status==='conflict-copy-saved' ? '已保存到 '+receipt.name : '已保存到本机'; emit();
    log(`场景已保存到本机 · ${scene.objects.length} 个对象`,'result');
    return scene;
  };

  const loadScene=async()=>{
    try {
      let scene=worldSession?.open ? null : await sceneStore.load();
      if (!scene && !worldSession?.open) {
        log('尚无本机场景存档','error');
        return null;
      }
      assertWorldIdle();
      editor.select(null);
      if (worldSession?.open) {
        const result=await worldSession.open(null,{requireSaved:true});
        if(result.status==='missing'){log('尚无本机场景存档','error');return null;}
        scene=result.restoration.scene;
      }
      else await world.restore(scene);
      fileStatus='本机场景已恢复'; emit();
      log(`场景已恢复 · ${world.queries.listObjects().length} 个对象`,'result');
      return scene;
    } catch (error) {
      fileStatus='恢复失败：'+error.message; emit();
      log(`恢复错误：${error.message}`,'error');
      return null;
    }
  };

  const exportWorldPackage = async () => {
    try {
      assertWorldIdle();
      const root = await exportWorldFile(world,currentEnvironmentDefinition().id);
      fileStatus='世界包已导出'; emit();
      log('世界包已导出 · '+root.hash.slice(0,12),'result');
      return root;
    } catch(error) {
      if(error.name==='AbortError') {fileStatus='已取消导出';emit();return null;}
      fileStatus='导出失败：'+error.message;emit();
      log('世界包导出错误：'+error.message,'error');
      return null;
    }
  };

  const importWorldPackage = async(file) => {
    if(!file)return null;
    try {
      assertWorldIdle();
      fileStatus='正在验证和导入世界包…';emit();
      const summary=await importWorldFile(world,file);
      editor.select(null);
      // The world archive stays on disk; do not flatten large worlds into localStorage JSON.
      fileStatus='世界包已导入（刷新后可重新导入该文件）';emit();
      log('世界包已导入 · '+summary.entities+' 个对象','result');
      return summary;
    } catch(error) {
      fileStatus='导入失败：'+error.message;emit();
      log('世界包导入错误：'+error.message,'error');
      return null;
    }
  };

  const saveBudget=()=>{
    // The count is only an estimate; a disposed store must not break the toolbar.
    try{return sceneFacade.saveBudget?.()||null;}catch{return null;}
  };
  const exportOptions=()=>({
    originalOnly:Boolean(sceneStore.key && worldSession?.autosave?.blockedKey===sceneStore.key),
    portable:Boolean(environmentProviderOf(world.environment)||findProjectEnvironment(world.environment?.id)),
    budget:saveBudget()
  });

  /** @param {'archive'|'project'|'snapshot'|'original'} [format] */
  const exportScene=async(format)=>{
    try {
      const {originalOnly,portable}=exportOptions();
      format ??= originalOnly ? 'original' : portable ? 'archive' : 'snapshot';
      if(originalOnly && format!=='original') throw new Error('WORLD_SESSION_RESTORE_FAILED');
      if(format==='original'){
        if(!originalOnly) throw new Error('ORIGINAL_SAVE_UNAVAILABLE');
        const original=await sceneStore.originalText();
        downloadBlob('agentscape-original.json',new Blob([original],{type:'application/json'}));
        return original;
      }
      assertWorldIdle();
      if((format==='project'||format==='archive') && !portable) throw new Error('UNSUPPORTED_PROJECT_ENVIRONMENT');
      if(format==='archive'){
        const options={readResource:(_url,id)=>world.assetModule.readAssetBytes(id)};
        const streamed=await exportSceneArchiveFile(sceneFacade,currentEnvironmentDefinition().id,options);
        if(streamed){
          fileStatus='已流式导出 .scape 世界存档（二进制资源）';emit();log(fileStatus,'result');
          return streamed;
        }
        const receipt=await sceneFacade.saveArchive(options);
        if(receipt.status!=='succeeded')throw new Error(receipt.diagnostics?.[0]?.code||'PROJECT_EXPORT_FAILED');
        downloadBlob('agentscape-'+currentEnvironmentDefinition().id+'.scape',new Blob([receipt.value],{type:'application/zip'}));
        fileStatus='已导出 .scape 世界存档（二进制资源）';emit();log(fileStatus,'result');
        return receipt.value;
      }
      const receipt = format==='project' ? await sceneFacade.save({readResource:(_url,id)=>world.assetModule.readAssetBytes(id)}) : null;
      if(receipt&&receipt.status!=='succeeded')throw new Error(receipt.diagnostics?.[0]?.code||'PROJECT_EXPORT_FAILED');
      const scene = receipt ? receipt.value : world.serialize({name:'AgentScape World'});
      downloadJson(`agentscape-${currentEnvironmentDefinition().id}.${format}.json`,scene);
      fileStatus=format==='project' ? '已导出含资源的项目 JSON' : '已导出运行快照（不含资源文件）'; emit();
      log(fileStatus,'result');
      return scene;
    } catch(error) {
      const limited=['RESOURCE_LIMIT','DOCUMENT_LIMIT'].includes(error.code||error.message);
      fileStatus='导出失败：'+error.message+(limited?' · 请改用“导出世界包”（分块存储资源），避免丢失资源。':'');
      emit(); log(fileStatus,'error'); return null;
    }
  };

  const importScene=async(file)=>{
    if (!file) return null;
    try {
      fileStatus='正在预检项目…'; emit();
      if(file.size>96*1024*1024) throw new Error('PROJECT_LIMIT');
      const header=file instanceof Blob?new Uint8Array(await file.slice(0,4).arrayBuffer()):null;
      const binary=/\.scape$/i.test(file.name||'')||header?.[0]===0x50&&header?.[1]===0x4b;
      const scene=binary?file:JSON.parse(await file.text());
      assertWorldIdle();
      if(sceneStore.key && worldSession?.autosave?.blockedKey===sceneStore.key) throw new Error('WORLD_SESSION_RESTORE_FAILED');
      if(binary||scene.schema==='agentscape.project-bundle') await sceneFacade.importProject(scene);
      else await world.restore(scene);
      editor.select(null);
      let receipt;
      try {
        receipt=await sceneStore.save(world.serialize({name:'AgentScape World'}));
      } catch(error) {
        fileStatus='已导入当前场景，但本机保存失败：'+error.message; emit();
        log(fileStatus,'error');
        return scene;
      }
      fileStatus=receipt?.status==='conflict-copy-saved' ? '项目已导入到 '+receipt.name : '项目已导入'; emit();
      log(`场景已导入 · ${world.store?.list?.().length ?? scene.objects?.length ?? 0} 个对象`,'result');
      return scene;
    } catch (error) {
      fileStatus='项目导入失败：'+error.message; emit();
      log(`导入错误：${error.message}`,'error');
      return null;
    }
  };

  const runHistory=async(direction)=>{
    if (editor.interactionMode === 'explore') return false;
    try {
      assertWorldIdle();
      editor.select(null);
      await world.history[direction]();
      return true;
    } catch (error) {
      log(`${direction === 'undo' ? '撤销' : '重做'}失败：${error.message}`,'error');
      return false;
    }
  };

  const duplicate=()=>editor.duplicateSelected().catch((error)=>log(`错误：${error.message}`,'error'));
  const remove=()=>editor.deleteSelected()?.catch?.((error)=>log(`错误：${error.message}`,'error'));

  const onKeyDown=(event)=>{
    if (world.rendering?.creativeView || editor.interactionMode === 'explore' || event.defaultPrevented || event.target?.isContentEditable) return;
    if (event.target?.matches?.('input, textarea, select')) return;
    const command=event.ctrlKey || event.metaKey;
    if (command && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      void runHistory(event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (command && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      void runHistory('redo');
      return;
    }
    if(!command && !event.altKey && event.key.toLowerCase()==='f' && editor.selectedId)editor.focusSelection?.();
    if (event.key.toLowerCase() === 'w') setMode('translate');
    if (event.key.toLowerCase() === 'e') setMode('rotate');
    if (event.key === 'Delete' || event.key === 'Backspace') remove();
  };
  globalThis.window?.addEventListener?.('keydown',onKeyDown);
  disposers.push(()=>globalThis.window?.removeEventListener?.('keydown',onKeyDown));

  return {
    subscribe,
    organize:(action)=>editor.organization.change(action).catch(error=>log('对象操作失败：'+error.message,'error')),
    setSnap:(value)=>{editor.organization.setSnap(value);emit();},
    focusSelection:()=>editor.focusSelection(),
    alignSelection:(axis)=>editor.alignSelection(axis).catch(error=>log('对齐失败：'+error.message,'error')),
    clearSelection:()=>editor.select(null),
    onContext:(listener)=>world.events.on('editor.context',listener),
    snapshot:getSnapshot,
    setMode,
    setPresentation,cameraFromView,setCreativeView,captureStill,exportGLB,
    setRenderScale:scale=>{world.rendering?.setPixelRatioScale(scale);emit();},
    listCopies:async()=>({base:sceneStore.baseKey,active:sceneStore.key,rows:await sceneStore.copies()}),
    openCopy:id=>worldSession.openCopy(id),
    renameCopy:(id,name,version)=>sceneStore.renameCopy(id,name,version),
    resetWorld,
    saveScene,
    loadScene,
    exportScene, exportOptions,
    importScene,
    exportWorldPackage,
    importWorldPackage,
    undo:()=>runHistory('undo'),
    redo:()=>runHistory('redo'),
    duplicate,
    deleteSelected:remove,
    dispose() {
      if (resetWorldTimer != null) clearTimeout(resetWorldTimer);
      resetWorldTimer=null;
      clear();
      while (disposers.length) disposers.pop()?.();
    }
  };
}

function downloadJson(filename,value) {
  const blob=new Blob([JSON.stringify(value)],{ type:'application/json' });
  const url=URL.createObjectURL(blob);
  const anchor=document.createElement('a');
  anchor.href=url;
  anchor.download=filename;
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),0);
}

function downloadBlob(filename,blob){
  const url=URL.createObjectURL(blob);
  const anchor=document.createElement('a');anchor.href=url;anchor.download=filename;anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
