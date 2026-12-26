import {
  authoringWorldUrl,
  builtInWorldUrl,
  generatedArtifactWorldUrl,
  parseStudioRoute
} from '../navigation/StudioRoutes.js';
import { createStudioContent } from './createStudioContent.js';
import { createStudioDeveloperTools } from './createStudioDeveloperTools.js';
import { activateStudioWorld } from './activateStudioWorld.js';
import { SharedWorldRepository } from '../code-project/SharedWorldRepository.js';

const currentHref = () => globalThis.location?.href || 'http://127.0.0.1/';

export async function createStudioWorkspace({
  ui,
  environmentDefinition,
  environments,
  capabilityStatus,
  world,
  scene,
  authoringWorlds,
  studioTools,
  editor,
  worldSurface,
  taskPanel,
  gateway,
  lifecycle,
  codeProjects = null,
  reopenCodeRoute = null
}) {
  const enterEditor = (url,{ replace=false }={}) => {
    ui.setPage?.('world');
    const method=replace ? 'replaceState' : 'pushState';
    globalThis.history?.[method]?.(globalThis.history.state,'',url);
  };

  // Closing a code project resumes the base scene before the destination is ready.
  // Keep its canvas out of view across that handoff, including history navigation.
  let switching=0;
  let content;
  const transition=(open)=>async (...args)=>{
    content?.cancelPlacement();
    const viewport=ui.viewport;
    if(!viewport || !ui.isWorldVisible?.())return open(...args);
    switching++;
    viewport.setAttribute('aria-busy','true');
    try {
      return await open(...args);
    } finally {
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(--switching===0)viewport.removeAttribute('aria-busy');
      }));
    }
  };

  const openBuiltinWorld = transition(async (id,{ historyMode='push' }={}) => {
    await codeProjects?.close();
    const definition = environments.find(item => item.id === id);
    // Classic WebGL shaders cannot run on the WebGPURenderer WebGL backend.
    // Preserve local world state, then reopen through the existing Studio route.
    if (definition?.rendererMode === 'webgl-legacy' && !world.rendering?.renderer?.isWebGLRenderer) {
      if(world.mutationOwner || world.history?.pending || world.history?.suspended || scene?.getLifecycleState?.()==='executing') throw new Error("WORLD_MUTATION_BUSY");
      await lifecycle.worldSession.autosave.flush();
      await lifecycle.worldSession.autosave.flushPending?.();
      const target = new URL(builtInWorldUrl(currentHref(), id));
      target.searchParams.set('renderer', 'webgl-legacy');
      globalThis.location.assign(target.href);
      return {status:'world-reloading',environmentId:id};
    }
    await world.rendering?.ensureRenderer?.();
    const result = await lifecycle.openBuiltinWorld(id);
    if (historyMode !== 'none') {
      enterEditor(builtInWorldUrl(currentHref(),id),{ replace:historyMode === 'replace' });
    }
    return result;
  });

  const openGeneratedWorld = transition(async (artifactId,{ historyMode='push' }={}) => {
    await codeProjects?.close();
    await world.rendering?.ensureRenderer?.();
    const result = await lifecycle.openGeneratedWorld(artifactId);
    if (historyMode !== 'none') {
      enterEditor(generatedArtifactWorldUrl(currentHref(),artifactId),{ replace:historyMode === 'replace' });
    }
    return result;
  });

  const openAuthoringWorld = transition(async (id,{ historyMode='push' }={}) => {
    await codeProjects?.close();
    const result = await lifecycle.worldOpener.open({ kind:'authoring', id });
    if (historyMode !== 'none') {
      enterEditor(authoringWorldUrl(currentHref(),id),{ replace:historyMode === 'replace' });
    }
    return result;
  });

  const newAuthoringWorld = transition(async (options,{ historyMode='push' }={}) => {
    await codeProjects?.close();
    const result = await lifecycle.worldOpener.open({ kind:'authoring-new', options });
    if (historyMode !== 'none') {
      enterEditor(authoringWorldUrl(currentHref(),null),{ replace:historyMode === 'replace' });
    }
    return result;
  });

  ui.setWorldChangeHandler?.((id)=>openBuiltinWorld(id).catch((error)=>{
    taskPanel.log(`打开世界失败：${error.message}`,'error');
    return null;
  }));

  content = createStudioContent({
    ui,
    environmentDefinition,
    environments,
    world,
    scene,
    authoring:authoringWorlds?.authoring || null,
    studioTools,
    editor,
    taskPanel,
    openBuiltinWorld,
    beforeNavigate:()=>lifecycle.autosave.flushPending(),
    openGeneratedWorld
  });

  let developerTools, activation;
  try {
    developerTools = await createStudioDeveloperTools({
      ui,
      world,
      authoring:authoringWorlds?.authoring || null,
      studioTools,
      taskPanel,
      gateway,
      capabilityStatus
    });

    activation = await activateStudioWorld({
      ui,
      world,
      scene,
      authoringWorlds,
      editor,
      worldSurface,
      taskPanel,
      lifecycle,
      inspector:content.inspector,
      openAuthoringWorld,
      newAuthoringWorld,
      onAuthoringSaved:(record)=>{
        const href = currentHref();
        const route = parseStudioRoute(href);
        if (route.page !== 'world' || (!route.authoringNew && !route.authoringId)) return;
        globalThis.history?.replaceState?.(globalThis.history.state,'',authoringWorldUrl(href,record.id));
      }
    });
  } catch (error) {
    ui.setWorldChangeHandler?.(null);
    try { developerTools?.dispose(); } catch (cleanupError) { console.error('Studio developer cleanup failed', cleanupError); }
    try { content.dispose(); } catch (cleanupError) { console.error('Studio content cleanup failed', cleanupError); }
    throw error;
  }

  const initialQuery=new URL(currentHref()).searchParams;
  const restoreCode=reopenCodeRoute && transition(reopenCodeRoute);
  const applyWorldRoute = async (fromHistory=false) => {
    const route=parseStudioRoute(currentHref());
    if (route.page !== 'world') return;
    const code=codeProjects?.snapshot?.();
    if(fromHistory && restoreCode && !code?.visible && !code?.active){
      const query=new URL(currentHref()).searchParams;
      const keys=['codeWorld','codeProject','sharedCode'];
      if(keys.every(key=>query.get(key)===initialQuery.get(key))){
        await restoreCode();
        return;
      }
    }

    if (route.worldArtifactId) {
      if (lifecycle.worldSession.current?.persistenceSource !== 'artifact:' + route.worldArtifactId) {
        await openGeneratedWorld(route.worldArtifactId,{ historyMode:'none' });
      }
      return;
    }

    if(route.sharedDraftId){
      if(authoringWorlds?.status?.().id===route.sharedDraftId &&
          authoringWorlds?.status?.().active)return;
      const repository=new SharedWorldRepository();
      const record=await repository.get(route.sharedDraftId);
      if(record.kind!=='authoring-draft')throw new Error('WORLD_REPOSITORY_KIND_INVALID');
      if(!authoringWorlds)throw new Error('AUTHORING_WORLD_UNAVAILABLE');
      const exists=await authoringWorlds.store.load(record.id);
      if(!exists){
        await authoringWorlds.store.save({
          id:record.content.id,name:record.content.name,
          document:record.content.document,promotions:record.content.promotions||null
        });
      }
      await openAuthoringWorld(record.id,{historyMode:'none'});
      await activation.authoringControls?.refresh?.();
      return;
    }

    if (route.authoringId) {
      const draft=authoringWorlds?.status?.();
      if (!draft?.active || draft.id !== route.authoringId) {
        await openAuthoringWorld(route.authoringId,{ historyMode:'none' });
        await activation.authoringControls?.refresh?.();
      }
      return;
    }

    if (route.authoringNew) {
      const options = route.draftName ? { name:route.draftName } : {};
      if(new URL(currentHref()).searchParams.get('lesson')==='first')options.firstLesson=true;
      await newAuthoringWorld(options, { historyMode:'none' });
      await activation.authoringControls?.refresh?.();
      return;
    }

    if (route.worldId && (code?.visible || code?.active || authoringWorlds?.status?.().active || lifecycle.worldSession.current?.id !== route.worldId)) {
      await openBuiltinWorld(route.worldId,{ historyMode:'none' });
    }
  };

  const handlePopState = () => {
    void applyWorldRoute(true).catch((error)=>taskPanel.log(`恢复世界路由失败：${error.message}`,'error'));
  };
  const workspace = {
    dispose() {
      globalThis.window?.removeEventListener?.('popstate',handlePopState);
      ui.setWorldChangeHandler?.(null);
      activation.dispose();
      developerTools.dispose();
      content.dispose();
    }
  };
  globalThis.window?.addEventListener?.('popstate',handlePopState);
  try {
    await applyWorldRoute();
    return workspace;
  } catch(error) {
    workspace.dispose();
    throw error;
  }
}
