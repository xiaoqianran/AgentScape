import { AuthoringWorldStore } from '../persistence/AuthoringWorldStore.js';
import { authoringWorldUrl, builtInWorldUrl, codeWorldUrl } from '../navigation/StudioRoutes.js';

// The worlds index is usable without creating a renderer, physics engine or world session.
// The full Studio remains the only owner of world editing and generation capabilities.
export function createStudioLightweightWorkspace({ ui, environments, location = globalThis.location, onEnterRuntime = null, store = new AuthoringWorldStore() }) {
  let disposed = false;
  const listeners = new Set();
  let state = Object.freeze({ worlds:[], status:null, loading:true, fileError:'' });
  const notify = (patch) => {
    if (disposed) return;
    state = Object.freeze({ ...state, ...patch });
    for (const listener of listeners) listener();
  };
  const navigate = (url) => { location.assign(url); };
  const currentHref = () => location.href;
  const refresh = async () => {
    notify({ loading:true, fileError:'' });
    try { notify({ worlds:await store.list(), deletedWorlds:await store.list({deleted:true}), loading:false }); return true; }
    catch (error) { notify({ loading:false, fileError:error.message }); return false; }
  };
  const authoring = {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    snapshot:() => state,
    refresh,
    async open(id) { navigate(authoringWorldUrl(currentHref(),id)); return null; },
    async createNew() { navigate(authoringWorldUrl(currentHref(),null)); return null; },
    async rename(id,name) {
      const result = await store.rename(id,name);
      await refresh();
      return result;
    },
    async restoreDeleted(id,version) { await store.restoreDeleted(id,version); await refresh(); },
    async remove(id) {
      const result = await store.remove(id,state.worlds.find(row=>row.id===id)?.version);
      await refresh();
      return result;
    }
  };

  const openBuiltinWorld = async (id) => {
    const definition = environments.find(item => item.id === id);
    const url = new URL(builtInWorldUrl(currentHref(),id));
    if (definition?.rendererMode === 'webgl-legacy') url.searchParams.set('renderer','webgl-legacy');
    navigate(url.href);
  };
  ui.setWorldChangeHandler(openBuiltinWorld);
  ui.attachAuthoring(authoring);
  // Generated artifacts depend on the durable ArtifactModule index. Hydrate the
  // full Studio only when the generated collection is actually requested.
  ui.setWorldCollectionChangeHandler((collection) => {
    if (collection !== 'generated') return;
    const url = new URL(currentHref());
    url.searchParams.set('page','worlds');
    url.searchParams.set('collection','generated');
    url.searchParams.set('fullRuntime','1');
    navigate(url.href);
  });
  ui.attachWorldResources({snapshot:()=>({worlds:[]}),onChange:()=>()=>{}});
  // Keep the existing code-world entry visible. Opening it requests the full
  // runtime; the lightweight index must not instantiate a code editor.
  const codeStore=new AuthoringWorldStore({databaseName:'agentscape-code-projects'});
  let codeState=Object.freeze({visible:false,active:false,project:null,projects:[]});
  const codeListeners=new Set();
  const codeSnapshot=()=>codeState;
  const codeRefresh=async()=>{
    const projects=await codeStore.list();
    if(disposed)return projects;
    codeState=Object.freeze({...codeState,projects});
    for(const listener of codeListeners)listener();
    return projects;
  };
  ui.attachCodeProjects({
    subscribe:(listener)=>{codeListeners.add(listener);return ()=>codeListeners.delete(listener);},
    snapshot:codeSnapshot,
    refresh:codeRefresh,
    open:(id)=>{navigate(codeWorldUrl(currentHref(),{local:id}));},

    show:()=>{
      const url=new URL(currentHref());
      url.searchParams.set('page','worlds');
      url.searchParams.set('fullRuntime','1');
      url.searchParams.set('openCode','1');
      navigate(url.href);
    }
  });

  // Let the router commit the destination before activating the full workspace.

  const stop = ui.subscribeProductPage((page) => {
    if (page === 'worlds') return;
    setTimeout(()=>{
      if (disposed) return;
      if (onEnterRuntime) { onEnterRuntime(); return; }
      const url = new URL(currentHref());
      url.searchParams.set('page',page);
      navigate(url.href);
    },0);
  });
  // The shell is interactive immediately; IndexedDB metadata loads independently.
  void refresh();
  void codeRefresh().catch(error=>console.error('读取本机代码世界失败',error));
  ui.setRuntimeStatus('ready','工作台就绪');
  return {
    dispose() {
      disposed = true;
      stop();
      listeners.clear();
      codeListeners.clear();
      ui.setWorldCollectionChangeHandler(null);
      ui.attachAuthoring(null);
      ui.attachWorldResources(null);
      ui.attachCodeProjects(null);
      ui.setWorldChangeHandler(null);
    }
  };
}
