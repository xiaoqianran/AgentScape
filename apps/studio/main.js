import {isCodeProjectId} from '../../application/native-scene/CodeProjectIdentity.js';
import { ENVIRONMENTS } from '../../modules/world/content/environments.js';

import { clearLegacyEndpointOverrides, readCapabilityStatus } from './config/capabilityEntry.js';
import { resolveStudioEnvironment } from './bootstrap/resolveStudioEnvironment.js';
import { parseStudioRoute } from './navigation/StudioRoutes.js';
import { createStudioStartupMetrics } from './bootstrap/studioStartupMetrics.js';
import { createStudioStartupScope } from './bootstrap/createStudioStartupScope.js';

const startup = createStudioStartupScope();

async function main() {
  const metrics = createStudioStartupMetrics();
  metrics.mark('start');
  const app = document.querySelector('#app');
  clearLegacyEndpointOverrides();

  const params = new URLSearchParams(location.search);
  const environmentDefinition = resolveStudioEnvironment(params);

  const publishedCode=params.get('codeWorld');
  const localCode=params.get('codeProject');
  const sharedCode=params.get('sharedCode');
  const route = parseStudioRoute(location.href);
  const codeRoute=Boolean(publishedCode || localCode || sharedCode) && route.page !== 'worlds';
  const restoreWorld=route.page==='world' && Boolean(route.authoringId || route.authoringNew || route.sharedDraftId || route.worldArtifactId);
  let loading;
  if(codeRoute || restoreWorld){
    loading=document.createElement('p');
    loading.className='code-world-opening';
    loading.setAttribute('role','status');
    loading.textContent=codeRoute?'正在打开代码世界…':route.authoringNew?'正在创建世界…':'正在打开世界…';
    app.before(loading);
    app.style.visibility='hidden';
    app.inert=true;
  }
  const shellReady=import('./ui/AppShell.js').then(({createAppShell})=>{
    const ui=createAppShell({app,environmentDefinition,environments:ENVIRONMENTS});
    startup.add(()=>ui.destroyChrome?.());
    metrics.mark('shell-ready');
    return ui;
  });
  if (route.page === 'worlds' && params.get('fullRuntime') !== '1') {
    const [ui,{createStudioLightweightWorkspace}]=await Promise.all([shellReady,import('./bootstrap/createStudioLightweightWorkspace.js')]);
    let enterRuntime;
    const requested=new Promise(resolve=>{enterRuntime=resolve;});
    const lightweight=createStudioLightweightWorkspace({ui,environments:ENVIRONMENTS,
      onEnterRuntime:publishedCode || localCode || sharedCode ? null : enterRuntime});
    metrics.mark('worlds-ready');
    const leave=event=>{if(!event.persisted){lightweight.dispose();startup.dispose();}};
    window.addEventListener('pagehide',leave);
    await requested;
    window.removeEventListener('pagehide',leave);
    lightweight.dispose();
  }


  const [ui,capabilityStatus,{createStudioRuntime},{createStudioAgent},{createStudioWorldLifecycle},{createStudioWorkspace},published] = await Promise.all([
    shellReady,
    readCapabilityStatus().then(status=>{metrics.mark('capabilities-ready');return status;}),
    import('./bootstrap/createStudioRuntime.js'),
    import('./bootstrap/createStudioAgent.js'),
    import('./bootstrap/createStudioWorldLifecycle.js'),
    import('./bootstrap/createStudioWorkspace.js'),
    publishedCode && !sharedCode
      ? import('./code-project/PublishedCodeWorlds.js').then(module=>module.resolvePublishedCodeWorld(publishedCode))
      : null
  ]);
  ui.setRuntimeStatus('loading','启动中');
  metrics.mark('runtime-modules-ready');
  const runtime = startup.add(await createStudioRuntime({
    ui,
    environmentDefinition,
    params,
    capabilityStatus,
    deferBaseDriver:codeRoute || restoreWorld,
    deferPresentation:true,
    // Only environments whose factories are renderer-independent are admitted.
    deferRenderer:!ui.isWorldVisible() && !codeRoute && !restoreWorld && environmentDefinition.id==='woodland-workshop' && !params.has('renderer') && !params.has('openCode'),
    metrics
  }));

  metrics.mark('runtime-ready');
  const agent = startup.add(createStudioAgent({
    ui,
    world:runtime.world,
    scene:runtime.scene,
    agentTools:runtime.agentTools,
    codeProjects:runtime.codeProjects,
    runtimeTestTools:runtime.runtimeTestTools,
    capabilityStatus
  }));

  const lifecycle = startup.add(createStudioWorldLifecycle({
    world:runtime.world,
    studioTools:runtime.studioTools,
    environmentDefinition,
    environmentMaterializer:runtime.environmentMaterializer,
    authoringWorlds:runtime.authoringWorlds,
    worldSurface:runtime.worldSurface,
    taskPanel:agent.taskPanel
  }));

  const openCodeRoute=async()=>{

    const controller=runtime.codeProjects;
    if(sharedCode){
      const existing=await controller.store.load(sharedCode);
      if(existing)await controller.load(sharedCode);
      else await controller.importShared(sharedCode);
      // Shared JavaScript is untrusted. Import to the editor without execution;
      // only the explicit "Run code world" action can execute it.
    }else if(publishedCode){

      if(!published)throw new Error('CODE_WORLD_NOT_FOUND');
      const {openPublishedCodeWorld}=await import('./code-project/openPublishedCodeWorld.js');
      await openPublishedCodeWorld(controller,published);
    }else{
      if(!isCodeProjectId(localCode))throw new Error('CODE_PROJECT_ID_INVALID');
      await controller.load(localCode);
    }
    if(!sharedCode&&!controller.snapshot().requiresExplicitRun)await controller.run({expectedRevision:controller.snapshot().revision});
  };

  startup.add(await createStudioWorkspace({
    ui,
    environmentDefinition,
    environments:ENVIRONMENTS,
    capabilityStatus,
    world:runtime.world,
    scene:runtime.scene,
    authoringWorlds:runtime.authoringWorlds,
    studioTools:runtime.studioTools,
    editor:runtime.editor,
    worldSurface:runtime.worldSurface,
    taskPanel:agent.taskPanel,
    gateway:agent.gateway,
    lifecycle,
    codeProjects:runtime.codeProjects,
    reopenCodeRoute:codeRoute ? openCodeRoute : null
  }));

  metrics.mark('workspace-ready');
  if(publishedCode || localCode || sharedCode)await openCodeRoute();
  // Present the actual restored/bootstrapped world, never the transient empty scene.
  const warmup=params.get('gpuWarmup');
  if(!codeRoute && ui.isWorldVisible() && ['1','upload','all'].includes(warmup)){
    metrics.mark('gpu-warmup-start');
    const inert=app.inert;
    app.inert=true;
    try{
      const result=await runtime.prepareGpuWarmup({textures:warmup!=='1',compile:warmup!=='upload'});
      window.__agentScapeWarmup=result;
      metrics.mark('gpu-warmup-'+result.status);
    }finally{app.inert=inert;}
  }
  runtime.enablePresentation();
  if(loading){
    if(codeRoute && !runtime.codeProjects.snapshot().active){
      const syncDraftViewport=()=>{
        const {visible,active}=runtime.codeProjects.snapshot();
        ui.viewport.style.visibility=visible && !active ? 'hidden' : '';
        if(!visible && !active)runtime.resumeBaseDriver();
      };
      syncDraftViewport();
      startup.add(runtime.codeProjects.subscribe(syncDraftViewport));
    }
    if(!codeRoute)runtime.resumeBaseDriver();
    // The next frame renders the selected scene with its restored camera.
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    loading.remove();
    app.style.visibility='';
    app.inert=false;
  }
  if (params.get('openCode') === '1' || (route.page === 'world' && params.has('codeWorld') && !codeRoute)) {
    const url = new URL(location.href);
    url.searchParams.set('page','world');
    url.searchParams.delete('openCode');
    history.replaceState(history.state,'',url.href);
    runtime.codeProjects.show();
  }
  window.addEventListener('pagehide',event=>{ if (!event.persisted) startup.dispose(); });
}

main().catch((error)=>{
  console.error(error);
  startup.dispose();
  const panel = document.createElement('main');
  panel.className = 'startup-error';

  const heading = document.createElement('strong');
  heading.textContent = 'AgentScape 启动失败';

  const detail = document.createElement('p');
  detail.textContent = error?.message || '未知启动错误';

  const reload = document.createElement('button');
  reload.type = 'button';
  reload.textContent = '重新加载';
  reload.addEventListener('click',()=>location.reload());

  panel.append(heading,detail,reload);
  document.body.replaceChildren(panel);
});
