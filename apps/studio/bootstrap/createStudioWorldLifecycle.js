import { materializePersistedWorldEnvironment } from '../../../application/generation/PromptHybridWorldOrchestrator.js';
import { ENVIRONMENTS } from '../../../modules/world/content/environments.js';
import { AutosaveController } from '../persistence/AutosaveController.js';
import { RuntimeSceneStore } from '../persistence/RuntimeSceneStore.js';
import { StudioWorldOpener } from '../runtime/StudioWorldOpener.js';
import { WorldSession } from '../runtime/WorldSession.js';

export function createStudioWorldLifecycle({
  world,
  studioTools,
  environmentDefinition,
  environmentMaterializer,
  authoringWorlds,
  worldSurface,
  taskPanel
}) {
  const sceneStore = new RuntimeSceneStore();
  const autosave = new AutosaveController({
    runtime:world,
    store:sceneStore,
    delayMs:600
  }).start();

  const saveOnHide = () => {
    if (document.visibilityState === 'hidden') autosave.flushPending().catch(()=>{});
  };
  const warnBeforeUnload = event => {
    if (autosave.state === 'saved') return;
    event.preventDefault();
    event.returnValue = '';
    autosave.flushPending().catch(()=>{});
  };
  document.addEventListener('visibilitychange',saveOnHide);
  window.addEventListener('beforeunload',warnBeforeUnload);

  const worldSession = new WorldSession({
    world,
    tools:studioTools,
    store:sceneStore,
    autosave,
    builtins:ENVIRONMENTS,
    fallback:environmentDefinition,
    onIdentityChange:(identity)=>worldSurface.setIdentity(identity),
    onEnvironmentChange:(event)=>worldSurface.bindEnvironment(event),
    log:(text,kind)=>taskPanel.log(text,kind)
  });

  const worldOpener = new StudioWorldOpener({
    session:worldSession,
    builtins:ENVIRONMENTS,
    materializeBuiltin:(definition)=>environmentMaterializer.materialize(definition,{ scene:world.scene, renderer:world.rendering?.renderer || null }),
    materializeGenerated:(artifactId)=>materializePersistedWorldEnvironment(world,artifactId),
    authoring:authoringWorlds
  });

  const openGeneratedWorld = async (manifestArtifactId) => {
    const result = await worldOpener.open({ kind:'generated', artifactId:manifestArtifactId });
    taskPanel.log(
      `已打开生成世界：${result.environmentId || manifestArtifactId} · 清理 ${result.clearedObjects || 0} 个对象`,
      'result'
    );
    return result;
  };

  const openBuiltinWorld = async (id) => {
    const result = await worldOpener.open({ kind:'builtin', id });
    taskPanel.log(`已打开内置世界：${worldSession.current.title}`,'result');
    return result;
  };

  return {
    sceneStore,
    autosave,
    worldSession,
    worldOpener,
    openGeneratedWorld,
    openBuiltinWorld,
    dispose() {
      document.removeEventListener('visibilitychange',saveOnHide);
      window.removeEventListener('beforeunload',warnBeforeUnload);
      worldSession.dispose();
    }
  };
}
