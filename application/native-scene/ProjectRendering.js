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
      fitViewport(container,renderer,camera){
        if(!container||typeof ResizeObserver==='undefined')return;
        signal.throwIfAborted();
        const fit=()=>{
          const width=container.clientWidth,height=container.clientHeight;
          if(signal.aborted||!width||!height)return;
          renderer.setSize(width,height);
          if(camera.isPerspectiveCamera){
            camera.aspect=width/height;
            camera.updateProjectionMatrix();
          }
        };
        const observer=new ResizeObserver(fit);
        observer.observe(container);
        // The project may write window dimensions again in its own handler.
        window.addEventListener('resize',fit,{signal});
        owned.push(()=>observer.disconnect());
        fit();
      },
      async loadEmbeddedGlb(bytes,renderer){
        const {loadEmbeddedGltfScene}=await import('../../modules/asset/AssetModule.js');
        const {disposeObject3D}=await import('../../modules/rendering/disposeObject3D.js');
        return own(()=>loadEmbeddedGltfScene(bytes,renderer),disposeObject3D);
      },
      async orbit(camera,element){
        const {OrbitControls}=await import('three/addons/controls/OrbitControls.js');
        return own(()=>new OrbitControls(camera,element),controls=>controls.dispose());
      },
      async debugPanel(container,options){
        if(!container)throw new Error('PROJECT_GUI_CONTAINER_REQUIRED');
        const {GUI}=await import('three/addons/libs/lil-gui.module.min.js');
        return own(()=>{
          const gui=new GUI({...options,container});
          Object.assign(gui.domElement.style,{position:'absolute',right:'0',top:'0',zIndex:'1'});
          return gui;
        },gui=>gui.destroy());
      },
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
