// Optional shared renderer services; the authored project still controls drawing.
export function createProjectRendering(signal) {
  const owned=[];
  async function own(create,dispose){
    signal.throwIfAborted();
    const resource=await create();
    if(signal.aborted){await dispose(resource);signal.throwIfAborted();}
    owned.push(()=>dispose(resource));return resource;
  }
  return {
    api:Object.freeze({
      async createRenderer(options){
        const {createRenderer,disposeOwnedRenderer}=await import('../../modules/rendering/createRenderer.js');
        return own(()=>createRenderer(options),value=>disposeOwnedRenderer(value.renderer));
      },
      async createPostFx(options){
        const {WebGpuPostFxPipeline}=await import('../../modules/rendering/WebGpuPostFxPipeline.js');
        return own(()=>new WebGpuPostFxPipeline(options),value=>value.dispose());
      },
      async loadGaussian(options){
        const {loadGaussianSplatVisual}=await import('../../modules/rendering/loadGaussianSplatVisual.js');
        const loadSignal=options?.signal?AbortSignal.any([signal,options.signal]):signal;
        return own(()=>loadGaussianSplatVisual({...options,signal:loadSignal}),value=>value.dispose());
      },
      async createStaticMerge(scene,meshes,options){
        const {StaticMeshMerge}=await import('../../modules/rendering/StaticMeshMerge.js');
        return own(()=>new StaticMeshMerge(scene,meshes,options),value=>value.dispose());
      },
      async createMeshlets(renderer,meshes,occluders,onError,options){
        const {GpuMeshlets}=await import('../../modules/rendering/GpuMeshlets.js');
        return own(()=>new GpuMeshlets(renderer,meshes,occluders,onError,options),value=>value.dispose());
      }
    }),
    dispose(){
      for(const dispose of owned.splice(0).reverse()){
        try{Promise.resolve(dispose()).catch(error=>console.warn('Project rendering cleanup failed',error));}
        catch(error){console.warn('Project rendering cleanup failed',error);}
      }
    }
  };
}
