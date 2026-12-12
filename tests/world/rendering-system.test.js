import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RenderingSystem } from '../../modules/world/runtime/systems/RenderingSystem.js';

const createHarness = () => {
  const domElement = { remove: vi.fn() };
  const renderer = {
    backend: { isWebGLBackend:true, trackTimestamp:false },
    domElement,
    shadowMap: {},
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    render: vi.fn(),
    dispose: vi.fn()
  };
  const container = {
    clientWidth: 800,
    clientHeight: 400,
    appendChild: vi.fn()
  };
  const controls = {
    enableDamping: false,
    target: new THREE.Vector3(),
    update: vi.fn(),
    dispose: vi.fn()
  };
  const rendererFactory = vi.fn(async () => ({ renderer, info:{ backend:'webgl2' } }));
  const controlsFactory = vi.fn(() => controls);
  return { renderer, container, controls, rendererFactory, controlsFactory, domElement };
};

describe('RenderingSystem', () => {
  beforeEach(()=>vi.stubGlobal('Image',class {}));
  afterEach(()=>vi.unstubAllGlobals());

  it('defers GPU allocation, coalesces activation and preserves the CPU viewport and camera',async()=>{
    const h=createHarness(),scene=new THREE.Scene(),events={emit:vi.fn()};
    const r=new RenderingSystem({container:h.container,scene,events,rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory,deferRenderer:true,canvasFactory:()=>h.domElement});
    await r.init();
    expect(h.rendererFactory).not.toHaveBeenCalled();
    expect(r.diagnostics().backend).toBe('deferred');
    const viewport=r.viewport();
    r.applyEnvironment({camera:{position:[2,3,4],target:[1,0,0]},rendering:{exposure:1.7}});
    r.applyCameraState({position:[9,8,7],target:[3,2,1]});
    r.render();
    expect(h.renderer.render).not.toHaveBeenCalled();
    await Promise.all([r.ensureRenderer(),r.ensureRenderer()]);
    expect(h.rendererFactory).toHaveBeenCalledOnce();
    expect(h.rendererFactory.mock.calls[0][0].canvas).toBe(h.domElement);
    expect(r.viewport()).toEqual(viewport);
    expect(r.cameraState()).toEqual({position:[9,8,7],target:[3,2,1]});
    expect(h.renderer.toneMappingExposure).toBe(1.7);
    expect(h.container.appendChild).toHaveBeenCalledOnce();
    expect(h.controlsFactory).toHaveBeenCalledOnce();
    expect(r.rendererReady).toBe(true);
    expect(events.emit).toHaveBeenCalledWith('renderer.activated',{renderer:h.renderer});
    r.dispose();
    await r.disposal;
    expect(h.domElement.remove).toHaveBeenCalledOnce();
    expect(h.renderer.dispose).toHaveBeenCalledOnce();
  });

  it('releases a late GPU allocation when the headless viewport is disposed',async()=>{
    const h=createHarness();let resolve;
    h.rendererFactory.mockImplementationOnce(()=>new Promise(ok=>{resolve=ok;}));
    const r=new RenderingSystem({container:h.container,scene:new THREE.Scene(),rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory,deferRenderer:true,canvasFactory:()=>h.domElement});
    await r.init();
    const activated=r.ensureRenderer(),rejected=expect(activated).rejects.toMatchObject({code:'RENDERING_DISPOSED'});
    r.dispose();
    resolve({renderer:h.renderer,info:{backend:'webgl2'}});
    await rejected;await r.disposal;
    expect(h.renderer.dispose).toHaveBeenCalledOnce();
    expect(r.renderer).toBeNull();
    expect(r.rendererReady).toBe(false);
    expect(h.domElement.remove).toHaveBeenCalledOnce();
  });

  it('precompiles the real postfx pass and restores the renderer state',async()=>{
    const h=createHarness(),scene=new THREE.Scene();
    h.renderer.backend={isWebGPUBackend:true};
    const saved={target:{id:'target'},mrt:{id:'mrt'},context:{id:'context'}};
    Object.assign(h.renderer,{compileAsync:vi.fn(),getRenderTarget:()=>saved.target,getMRT:()=>saved.mrt,contextNode:saved.context,setRenderTarget:vi.fn(),setMRT:vi.fn()});
    const pass={setup:vi.fn(),compileAsync:vi.fn(async()=>{h.renderer.contextNode={id:'temporary'};})};
    const fx={enabled:true,prepareCamera:vi.fn(),ensureGraph:vi.fn(),scenePass:pass,dispose:vi.fn()};
    const r=new RenderingSystem({container:h.container,scene,rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory,postFxFactory:()=>fx});
    try{
      await r.init();
      expect(await r.warmupFirstFrame()).toMatchObject({status:'ready'});
      expect(pass.compileAsync).toHaveBeenCalledExactlyOnceWith(h.renderer);
      expect(h.renderer.compileAsync).not.toHaveBeenCalled();
      expect(h.renderer.setRenderTarget).toHaveBeenLastCalledWith(saved.target);
      expect(h.renderer.setMRT).toHaveBeenLastCalledWith(saved.mrt);
      expect(h.renderer.contextNode).toBe(saved.context);
      pass.compileAsync.mockRejectedValueOnce(Error('compile failure'));
      expect(await r.warmupFirstFrame()).toMatchObject({status:'failed'});
      expect(r.warmupTask).toBeNull();
      expect(h.renderer.contextNode).toBe(saved.context);
    }finally{r.dispose();await r.disposal;}
  });

  it('keeps temporal meshlet culling opt-in and does not compact instances during TAA',async()=>{
    const h=createHarness(),scene=new THREE.Scene();
    const guard=new THREE.PerspectiveCamera(),fx={enabled:true,options:{antialias:'taa'},prepareCamera:vi.fn(c=>c),getTemporalCullCamera:vi.fn(()=>guard),render:vi.fn(()=>true),dispose:vi.fn()};
    const rendering=new RenderingSystem({container:h.container,scene,rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory,postFxFactory:()=>fx});
    await rendering.init();
    const meshlets={render:vi.fn((camera,draw)=>draw()),dispose:vi.fn(),batches:[]},instances={render:vi.fn((camera,draw)=>draw()),dispose:vi.fn(),batches:[]};
    rendering.gpuMeshlets=meshlets;rendering.gpuStaticInstances=instances;
    try{
      rendering.renderPostprocessedWorld(rendering.camera);expect(fx.render).toHaveBeenCalledOnce();expect(meshlets.render).not.toHaveBeenCalled();
      fx.options.temporalMeshlets=true;
      rendering.renderPostprocessedWorld(rendering.camera);expect(meshlets.render).toHaveBeenCalledWith(guard,expect.any(Function));
      expect(fx.render).toHaveBeenLastCalledWith(rendering.camera);expect(instances.render).not.toHaveBeenCalled();
    }finally{rendering.dispose();}
  });
  it('passes the real renderer and active camera to generated chunk admission',async()=>{
    const h=createHarness(),scene=new THREE.Scene();
    const rendering=new RenderingSystem({container:h.container,scene,rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory});
    await rendering.init();
    const update=vi.fn(),dispose=vi.fn(),status=vi.fn(()=>({presentation:{firstDraws:2}}));
    const createVisualChunks=vi.fn(()=>({update,dispose,status}));
    try{
      rendering.applyEnvironment({createVisualChunks});
      expect(createVisualChunks).toHaveBeenCalledWith(scene,expect.any(Function),{renderer:h.renderer});
      rendering.render(1);
      expect(update).toHaveBeenLastCalledWith(expect.any(THREE.Vector3),{camera:rendering.camera});
      expect(rendering.diagnostics().generatedVisualResidency).toEqual({presentation:{firstDraws:2}});
      const camera=new THREE.PerspectiveCamera();
      rendering.setPresentation({},camera);rendering.setCreativeView(true);
      rendering.render(2);
      expect(update).toHaveBeenLastCalledWith(expect.any(THREE.Vector3),{camera:rendering.previewCamera});
      rendering.setCreativeView(false);
      rendering.applyEnvironment({});
      expect(dispose).toHaveBeenCalledTimes(1);
      expect(rendering.diagnostics()).not.toHaveProperty('generatedVisualResidency');
    }finally{rendering.dispose();}
  });

  it('uses the active render camera for residency and detaches the previous environment hook',async()=>{
    const h=createHarness(),scene=new THREE.Scene();
    const rendering=new RenderingSystem({container:h.container,scene,rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory});
    await rendering.init();
    const status=vi.fn(()=>({resident:3}));
    const updateVisualResidency=vi.fn();
    try {
      rendering.applyEnvironment({updateVisualResidency,visualPartition:{status},camera:{position:[2,3,4]}});
      rendering.render(1);
      expect(updateVisualResidency).toHaveBeenLastCalledWith(rendering.camera);
      expect(rendering.diagnostics().visualResidency).toEqual({resident:3});
      const camera=new THREE.PerspectiveCamera();
      rendering.setPresentation({},camera);
      rendering.setCreativeView(true);
      rendering.render(2);
      expect(updateVisualResidency).toHaveBeenLastCalledWith(rendering.previewCamera);
      rendering.setCreativeView(false);
      const replacement=new THREE.Scene();rendering.addAuthoringScene(replacement,{mode:'replace'});
      updateVisualResidency.mockClear();
      rendering.render(3);expect(updateVisualResidency).not.toHaveBeenCalled();
      rendering.removeAuthoringScene(replacement);
      rendering.applyEnvironment({});
      rendering.render(4);expect(updateVisualResidency).not.toHaveBeenCalled();
      expect(rendering.diagnostics()).not.toHaveProperty('visualResidency');
    } finally {rendering.dispose();}
  });
  it('supports an opt-in pixel-ratio scale while preserving the viewport layout',async()=>{
    const h=createHarness();
    const rendering=new RenderingSystem({
      container:h.container,scene:new THREE.Scene(),pixelRatioScale:0.75,
      rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory
    });
    await rendering.init();
    const raw=typeof devicePixelRatio==='number'?devicePixelRatio:1;
    expect(h.renderer.setPixelRatio).toHaveBeenCalledWith(raw*0.75);
    expect(h.renderer.setSize).toHaveBeenCalledWith(800,400,false);
    expect(rendering.camera.aspect).toBe(2);
    rendering.dispose();
    expect(()=>new RenderingSystem({container:{},scene:new THREE.Scene(),pixelRatioScale:2.5}))
      .toThrow(RangeError);
  });
  it('renders a native 4K viewport and updates DPR without a CSS resize', async () => {
    const h=createHarness();
    vi.stubGlobal('devicePixelRatio',1);
    h.container.clientWidth=3840; h.container.clientHeight=2160;
    const rendering=new RenderingSystem({container:h.container,scene:new THREE.Scene(),
      rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory});
    try {
      await rendering.init();
      expect(h.renderer.setPixelRatio).toHaveBeenLastCalledWith(1);
      expect(h.renderer.setSize).toHaveBeenLastCalledWith(3840,2160,false);
      expect(rendering.diagnostics().resolution).toMatchObject({
        cssWidth:3840,cssHeight:2160,devicePixelRatio:1,effectivePixelRatio:1,pixelBudget:null,hardwareLimited:false
      });
      h.container.clientWidth=1920; h.container.clientHeight=1080;
      rendering.resize();
      vi.stubGlobal('devicePixelRatio',2);
      rendering.render(1);
      expect(h.renderer.setPixelRatio).toHaveBeenLastCalledWith(2);
      expect(rendering.diagnostics().resolution).toMatchObject({devicePixelRatio:2,effectivePixelRatio:2});
    } finally { rendering.dispose(); vi.unstubAllGlobals(); }
  });

  it('keeps native 8K resolution and reports hardware clamping independently of quality scale', async () => {
    const h=createHarness();
    vi.stubGlobal('devicePixelRatio',2);
    h.renderer.backend={isWebGLBackend:true,gl:{MAX_TEXTURE_SIZE:1,MAX_RENDERBUFFER_SIZE:2,MAX_VIEWPORT_DIMS:3,
      getParameter:id=>({1:8192,2:8192,3:[8192,8192]})[id]}};
    h.container.clientWidth=3840; h.container.clientHeight=2160;
    const rendering=new RenderingSystem({container:h.container,scene:new THREE.Scene(),
      rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory});
    try {
      await rendering.init();
      expect(h.renderer.setPixelRatio).toHaveBeenLastCalledWith(2);
      h.container.clientWidth=7680; h.container.clientHeight=4320;
      rendering.resize();
      expect(rendering.diagnostics().resolution).toMatchObject({
        requestedPixelRatio:2,hardwareLimited:true,maxWidth:8192,maxHeight:8192
      });
      expect(h.renderer.setPixelRatio.mock.lastCall[0]).toBeCloseTo(8192/7680);
    } finally { rendering.dispose(); vi.unstubAllGlobals(); }
  });

  it('releases the owned WebGL context after asynchronous backend cleanup', async () => {
    const h = createHarness();
    let finish;
    h.renderer.dispose.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const loseContext = vi.fn();
    h.renderer.backend.gl = { getExtension: vi.fn(() => ({ loseContext })) };
    const rendering = new RenderingSystem({ container:h.container, scene:new THREE.Scene(),
      rendererFactory:h.rendererFactory, controlsFactory:h.controlsFactory });
    await rendering.init();
    rendering.dispose();
    expect(h.domElement.remove).toHaveBeenCalledOnce();
    expect(loseContext).not.toHaveBeenCalled();
    finish();
    await rendering.disposal;
    expect(loseContext).toHaveBeenCalledOnce();
  });
  it('keeps the renderer matched to container layout changes without redundant resizes', async () => {
    const h = createHarness();
    const scene = new THREE.Scene();
    let observerCallback = null;
    let observer = null;
    class ResizeObserverStub {
      constructor(callback) {
        observerCallback = callback;
        this.observe = vi.fn();
        this.disconnect = vi.fn();
        observer = this;
      }
    }
    const rendering = new RenderingSystem({
      container:h.container,
      scene,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory,
      ResizeObserverClass:ResizeObserverStub
    });

    await rendering.init();
    expect(observer.observe).toHaveBeenCalledWith(h.container);
    expect(h.renderer.setSize).toHaveBeenCalledTimes(1);

    observerCallback();
    expect(h.renderer.setSize).toHaveBeenCalledTimes(1);

    h.container.clientWidth = 640;
    observerCallback();
    expect(h.renderer.setSize).toHaveBeenCalledTimes(2);
    expect(h.renderer.setSize).toHaveBeenLastCalledWith(640, 400, false);
    expect(rendering.camera.aspect).toBe(1.6);

    observerCallback();
    expect(h.renderer.setSize).toHaveBeenCalledTimes(2);

    rendering.dispose();
    expect(observer.disconnect).toHaveBeenCalledOnce();
  });

  it('owns renderer, camera, controls and environment presentation', async () => {
    const h = createHarness();
    const scene = new THREE.Scene();
    const rendering = new RenderingSystem({
      container:h.container,
      scene,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory
    });

    await rendering.init();
    await rendering.applyEnvironment({
      rendering:{ background:0x112233, fog:{ color:0x334455, near:4, far:30 }, exposure:1.4 },
      camera:{ far:180, position:[2,3,4], target:[1,1,0] }
    });
    rendering.render(123);

    expect(h.container.appendChild).toHaveBeenCalledWith(h.domElement);
    expect(h.renderer.setSize).toHaveBeenCalledWith(800, 400, false);
    expect(rendering.camera.position.toArray()).toEqual([2,3,4]);
    expect(rendering.camera.far).toBe(180);
    expect(h.controls.target.toArray()).toEqual([1,1,0]);
    expect(scene.background.getHex()).toBe(0x112233);
    expect(scene.fog.near).toBe(4);
    expect(scene.fog.far).toBe(30);
    expect(h.renderer.toneMappingExposure).toBe(1.4);
    expect(h.renderer.render).toHaveBeenCalledWith(scene, rendering.camera);
  });

  it('owns IBL loading and releases the texture on dispose', async () => {
    const h = createHarness();
    const scene = new THREE.Scene();
    const texture = new THREE.Texture();
    texture.dispose = vi.fn();
    const environmentLoader = { loadAsync:vi.fn(async () => texture) };
    const rendering = new RenderingSystem({
      container:h.container,
      scene,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory,
      environmentLoader
    });

    await rendering.init();
    expect(rendering.applyEnvironment({ rendering:{ ibl:{ url:'room.hdr', intensity:1.6 } } })).toBe(true);
    await rendering.environmentTask;

    expect(environmentLoader.loadAsync).toHaveBeenCalledWith('room.hdr');
    expect(scene.environment).toBe(texture);
    expect(scene.environmentIntensity).toBe(1.6);

    rendering.dispose();
    expect(scene.environment).toBeNull();
    expect(texture.dispose).toHaveBeenCalledOnce();
  });

  it('keeps the world usable when optional IBL loading fails', async () => {
    const h = createHarness();
    const scene = new THREE.Scene();
    const events = { emit:vi.fn() };
    const environmentLoader = { loadAsync:vi.fn(async () => { throw new Error('missing HDR'); }) };
    const rendering = new RenderingSystem({
      container:h.container,
      scene,
      events,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory,
      environmentLoader
    });

    await rendering.init();
    const ok = rendering.applyEnvironment({
      rendering:{ background:0x123456, ibl:{ url:'missing.hdr' } },
      camera:{ position:[1,2,3], target:[0,1,0] }
    });

    expect(ok).toBe(true);
    expect(await rendering.environmentTask).toBe(false);
    expect(scene.background.getHex()).toBe(0x123456);
    expect(rendering.camera.position.toArray()).toEqual([1,2,3]);
    expect(events.emit).toHaveBeenCalledWith('renderer.environment-error', {
      url:'missing.hdr',
      message:'missing HDR'
    });
  });

  it('loads generated SPZ visuals only on WebGPU while keeping collision geometry visible to runtime systems', async () => {
    const h = createHarness();
    h.renderer.backend = { isWebGPUBackend:true, trackTimestamp:false };
    h.rendererFactory.mockResolvedValue({ renderer:h.renderer, info:{ backend:'webgpu' } });
    const scene = new THREE.Scene();
    const root = new THREE.Group();
    const floor = new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial());
    root.add(floor);
    scene.add(root);
    const visualObject = new THREE.Group();
    const dispose = vi.fn();
    const generatedVisualLoader = vi.fn(async () => ({object:visualObject,format:'spz',splatCount:134414,dispose}));
    const events = { emit:vi.fn() };
    const rendering = new RenderingSystem({
      container:h.container,
      scene,
      events,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory,
      generatedVisualLoader
    });

    await rendering.init();
    const environment={
      root,floor,
      generated:{
        coordinateSystem:'z-up',metersPerUnit:2,
        visual:{format:'spz',source:{data:new Uint8Array([1]),format:'spz'},status:'deferred'}
      }
    };
    rendering.applyEnvironment(environment);
    expect(await rendering.visualTask).toBe(true);

    expect(generatedVisualLoader).toHaveBeenCalledWith({ source:environment.generated.visual.source,renderer:h.renderer,signal:expect.any(AbortSignal) });
    expect(visualObject.scale.x).toBeCloseTo(2);
    expect(visualObject.scale.y).toBeCloseTo(2);
    expect(visualObject.scale.z).toBeCloseTo(2);
    expect(visualObject.quaternion.x).toBeCloseTo(-Math.SQRT1_2);
    expect(visualObject.quaternion.w).toBeCloseTo(Math.SQRT1_2);
    expect(root.children).toContain(visualObject);
    expect(floor.visible).toBe(true);
    expect(floor.material.visible).toBe(false);
    expect(environment.generated.visual.status).toBe('ready');
    expect(rendering.diagnostics().generatedVisual).toEqual({status:'ready',format:'spz',splatCount:134414,sourceSplatCount:134414,sampled:false});
    expect(events.emit).toHaveBeenCalledWith('renderer.generated-visual-ready',{format:'spz',splatCount:134414,sourceSplatCount:134414,sampled:false});

    rendering.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(floor.material.visible).toBe(true);
  });

  it('updates HTTP Gaussian pages from the active camera and retains managed-world disposal',async()=>{
    const h=createHarness();
    h.renderer.backend={isWebGPUBackend:true,trackTimestamp:false};
    h.rendererFactory.mockResolvedValue({renderer:h.renderer,info:{backend:'webgpu'}});
    const scene=new THREE.Scene(),root=new THREE.Group(),floor=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial());
    root.add(floor);scene.add(root);
    const object=new THREE.Group(),dispose=vi.fn(),update=vi.fn(()=>({mode:'http-streamed-lod',status:'ready',activeSplats:5120,sourceSplats:8192}));
    const loader=vi.fn(async()=>({object,format:'gaussian-pages',splatCount:2048,sourceSplatCount:8192,sampled:true,update,dispose}));
    const rendering=new RenderingSystem({container:h.container,scene,rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory,generatedVisualLoader:loader});
    await rendering.init();
    try{
      const source={format:'gaussian-pages',url:'https://example.org/manifest.json',maxResidentSplats:6144};
      rendering.applyEnvironment({root,floor,generated:{coordinateSystem:'y-up',metersPerUnit:1,visual:{format:'gaussian-pages',source}}});
      expect(await rendering.visualTask).toBe(true);
      expect(loader).toHaveBeenCalledWith({source,renderer:h.renderer,signal:expect.any(AbortSignal)});
      expect(floor.material.visible).toBe(false);
      rendering.render();
      expect(update).toHaveBeenCalledWith(rendering.camera);
      expect(rendering.diagnostics().generatedVisual).toMatchObject({format:'gaussian-pages',splatCount:5120,sourceSplatCount:8192,sampled:true,lod:{status:'ready'}});
      rendering.applyEnvironment({});
      expect(dispose).toHaveBeenCalledOnce();
      expect(floor.material.visible).toBe(true);
    }finally{rendering.dispose();}
  });

  it('cancels superseded Gaussian loads before their decoded resources can be installed', async () => {
    const h=createHarness();
    h.renderer.backend={isWebGPUBackend:true,trackTimestamp:false};
    let resolve;
    const loader=vi.fn(()=>new Promise(r=>{resolve=r;}));
    const rendering=new RenderingSystem({container:h.container,scene:new THREE.Scene(),
      rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory,generatedVisualLoader:loader});
    await rendering.init();
    try {
      const root=new THREE.Group(),floor=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial());
      rendering.applyEnvironment({root,floor,generated:{visual:{format:'spz',source:{url:'stale.spz'}}}});
      const pending=rendering.visualTask,signal=loader.mock.calls[0][0].signal;
      rendering.applyEnvironment({});
      expect(signal.aborted).toBe(true);
      const dispose=vi.fn(),object=new THREE.Group();
      resolve({object,dispose,splatCount:600001});
      expect(await pending).toBe(false);
      expect(dispose).toHaveBeenCalledOnce();
      expect(root.children).not.toContain(object);
      expect(rendering.diagnostics().generatedVisual.status).toBe('none');
      expect(floor.material.visible).toBe(true);
    } finally { rendering.dispose(); }
  });

  it('keeps the mesh fallback when SPZ rendering is unavailable on the WebGL backend', async () => {
    const h = createHarness();
    const floor = new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial());
    const generatedVisualLoader = vi.fn();
    const rendering = new RenderingSystem({
      container:h.container,
      scene:new THREE.Scene(),
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory,
      generatedVisualLoader
    });
    await rendering.init();
    const environment={
      root:new THREE.Group(),floor,
      generated:{coordinateSystem:'y-up',metersPerUnit:1,visual:{format:'spz',source:{url:'world.spz',format:'spz'},status:'deferred'}}
    };
    rendering.applyEnvironment(environment);

    expect(await rendering.visualTask).toBe(false);
    expect(generatedVisualLoader).not.toHaveBeenCalled();
    expect(floor.material.visible).toBe(true);
    expect(environment.generated.visual.status).toBe('unsupported-backend');
    expect(rendering.diagnostics().generatedVisual.status).toBe('unsupported-backend');
  });

  it('fails generated visual loading closed and preserves the mesh fallback', async () => {
    const h = createHarness();
    h.renderer.backend = { isWebGPUBackend:true, trackTimestamp:false };
    h.rendererFactory.mockResolvedValue({ renderer:h.renderer, info:{ backend:'webgpu' } });
    const floor = new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial());
    const events = { emit:vi.fn() };
    const rendering = new RenderingSystem({
      container:h.container,
      scene:new THREE.Scene(),
      events,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory,
      generatedVisualLoader:vi.fn(async()=>{ throw new Error('bad spz'); })
    });
    await rendering.init();
    const environment={
      root:new THREE.Group(),floor,
      generated:{coordinateSystem:'y-up',metersPerUnit:1,visual:{format:'spz',source:{url:'bad.spz',format:'spz'},status:'deferred'}}
    };
    rendering.applyEnvironment(environment);

    expect(await rendering.visualTask).toBe(false);
    expect(floor.material.visible).toBe(true);
    expect(environment.generated.visual.status).toBe('failed');
    expect(events.emit).toHaveBeenCalledWith('renderer.generated-visual-error',{format:'spz',message:'bad spz'});
  });

  it('disposes rendering resources without owning the shared scene', async () => {
    const h = createHarness();
    const scene = new THREE.Scene();
    const child = new THREE.Group();
    scene.add(child);
    const rendering = new RenderingSystem({
      container:h.container,
      scene,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory
    });

    await rendering.init();
    rendering.dispose();

    expect(h.controls.dispose).toHaveBeenCalledOnce();
    expect(h.renderer.dispose).toHaveBeenCalledOnce();
    expect(h.domElement.remove).toHaveBeenCalledOnce();
    expect(scene.children).toContain(child);
  });
  it('routes WebGPU frames through PostFX and exposes its diagnostics', async () => {
    const h = createHarness();
    h.renderer.backend = { isWebGPUBackend:true, trackTimestamp:false };
    h.rendererFactory.mockResolvedValue({ renderer:h.renderer, info:{ backend:'webgpu' } });
    const postFx = {
      enabled:true,
      render:vi.fn(),
      dispose:vi.fn(),
      diagnostics:vi.fn(() => ({ enabled:true, backend:'webgpu', effects:['gtao','bloom','fxaa'] }))
    };
    const postFxFactory = vi.fn(() => postFx);
    const rendering = new RenderingSystem({
      container:h.container,
      scene:new THREE.Scene(),
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory,
      postFxFactory
    });

    await rendering.init();
    rendering.render(42);

    expect(postFxFactory).toHaveBeenCalledOnce();
    expect(postFx.render).toHaveBeenCalledOnce();
    expect(h.renderer.render).not.toHaveBeenCalled();
    expect(rendering.diagnostics().postfx).toEqual({
      enabled:true,
      backend:'webgpu',
      effects:['gtao','bloom','fxaa']
    });

    rendering.dispose();
    expect(postFx.dispose).toHaveBeenCalledOnce();
  });

  it('reuses a pure-data view pose snapshot instead of allocating every frame', async () => {
    const h = createHarness();
    const rendering = new RenderingSystem({
      container:h.container,
      scene:new THREE.Scene(),
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory
    });

    await rendering.init();
    rendering.camera.position.set(1,2,3);
    rendering.camera.quaternion.set(0,0,0,1);
    const first = rendering.viewPose();
    rendering.camera.position.set(4,5,6);
    const second = rendering.viewPose();

    expect(second).toBe(first);
    expect(second.position).toBe(first.position);
    expect(second.rotation).toBe(first.rotation);
    expect(second).toEqual({ position:[4,5,6], rotation:[0,0,0,1] });
  });

  it('falls back to direct rendering if the WebGPU PostFX pipeline fails', async () => {
    const h = createHarness();
    const scene = new THREE.Scene();
    const events = { emit:vi.fn() };
    const postFx = {
      enabled:true,
      render:vi.fn(() => { throw new Error('shader compile failed'); }),
      dispose:vi.fn(),
      diagnostics:vi.fn(() => ({ enabled:true, backend:'webgpu', effects:['gtao'] }))
    };
    const rendering = new RenderingSystem({
      container:h.container,
      scene,
      events,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory,
      postFxFactory:() => postFx
    });

    await rendering.init();
    rendering.render(99);

    expect(postFx.dispose).toHaveBeenCalledOnce();
    expect(rendering.postFx).toBeNull();
    expect(h.renderer.render).toHaveBeenCalledWith(scene, rendering.camera);
    expect(events.emit).toHaveBeenCalledWith('renderer.postfx-error', {
      message:'shader compile failed',
      postfx:{ enabled:true, backend:'webgpu', effects:['gtao'] }
    });
  });

  it('preserves the postprocessed world when an empty authoring overlay is registered', async () => {
    const h = createHarness();
    const rendering = new RenderingSystem({
      container:h.container,
      scene:new THREE.Scene(),
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory
    });
    await rendering.init();
    const postFx = { enabled:true, render:vi.fn() };
    rendering.postFx = postFx;
    rendering.addAuthoringScene(new THREE.Scene(), { mode:'overlay' });

    rendering.render(1);

    expect(postFx.render).toHaveBeenCalledOnce();
    expect(h.renderer.render).not.toHaveBeenCalled();
  });

  it('composes populated overlays with the direct world buffer and resumes postfx when cleared', async () => {
    const h = createHarness();
    h.renderer.autoClear = true;
    const scene = new THREE.Scene();
    const overlay = new THREE.Scene();
    overlay.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    const rendering = new RenderingSystem({
      container:h.container,
      scene,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory
    });
    await rendering.init();
    const postFx = { enabled:true, render:vi.fn() };
    rendering.postFx = postFx;
    rendering.addAuthoringScene(overlay, { mode:'overlay' });
    const clears = [];
    h.renderer.render.mockImplementation(() => clears.push(h.renderer.autoClear));

    rendering.render(1);

    expect(postFx.render).not.toHaveBeenCalled();
    expect(h.renderer.render.mock.calls).toEqual([[scene, rendering.camera], [overlay, rendering.camera]]);
    expect(clears).toEqual([true, false]);
    expect(h.renderer.autoClear).toBe(true);
    expect(overlay.parent).toBeNull();

    overlay.clear();
    h.renderer.render.mockClear();
    rendering.render(2);
    expect(postFx.render).toHaveBeenCalledOnce();
    expect(h.renderer.render).not.toHaveBeenCalled();
  });

  it('draws a separate selection frame over visible drafts and tracks group bounds without modifying the document', async () => {
    const h=createHarness();
    const rendering=new RenderingSystem({
      container:h.container,scene:new THREE.Scene(),
      rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory
    });
    await rendering.init();
    rendering.postFx=null;
    const draft=new THREE.Scene();
    const group=new THREE.Group();
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());
    mesh.position.x=2;
    group.add(mesh);
    draft.add(group);
    rendering.addAuthoringScene(draft,{mode:'replace'});
    h.renderer.autoClear=true;
    rendering.setAuthoringSelection(draft,group);
    rendering.render(1);
    const {scene,frame}=rendering.selectionLayer;
    expect(h.renderer.render.mock.calls.map(([s])=>s)).toEqual([draft,scene]);
    expect(h.renderer.autoClear).toBe(true);
    expect(draft.children).toEqual([group]);
    expect(frame.box.getCenter(new THREE.Vector3()).x).toBeCloseTo(2);
    group.position.x=5;
    rendering.setAuthoringSceneMode(draft,'overlay');
    rendering.render(2);
    expect(frame.box.getCenter(new THREE.Vector3()).x).toBeCloseTo(7);
    expect(h.renderer.render.mock.calls.at(-1)[0]).toBe(scene);
    rendering.setAuthoringSceneMode(draft,'hidden');
    h.renderer.render.mockClear();
    rendering.render(3);
    expect(h.renderer.render).toHaveBeenCalledTimes(1);
    rendering.setAuthoringSceneMode(draft,'replace');
    rendering.setAuthoringSelection(null,null);
    h.renderer.render.mockClear();
    rendering.render(4);
    expect(h.renderer.render).toHaveBeenCalledTimes(1);
    await rendering.dispose();
  });

  it('renders authoring Scenes as hidden, overlay or full replacement without nesting Scenes', async () => {
    const h = createHarness();
    const scene = new THREE.Scene();
    const overlay = new THREE.Scene();
    overlay.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    const replacement = new THREE.Scene();
    const rendering = new RenderingSystem({
      container:h.container,
      scene,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory
    });

    await rendering.init();
    rendering.postFx = null;
    rendering.addAuthoringScene(overlay, { mode:'overlay' });
    rendering.render(1);

    expect(overlay.parent).toBeNull();
    expect(h.renderer.render.mock.calls.slice(-2)).toEqual([
      [scene, rendering.camera],
      [overlay, rendering.camera]
    ]);

    h.renderer.render.mockClear();
    rendering.addAuthoringScene(replacement, { mode:'replace' });
    rendering.render(2);

    // An empty replacement draft also renders the authoring stage grid so the
    // viewport never reads as a broken black screen.
    expect(replacement.parent).toBeNull();
    expect(h.renderer.render).toHaveBeenCalledTimes(2);
    expect(h.renderer.render).toHaveBeenNthCalledWith(1, replacement, rendering.camera);
    expect(h.renderer.render).toHaveBeenNthCalledWith(2, rendering.authoringStage, rendering.camera);

    h.renderer.render.mockClear();
    replacement.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));
    rendering.render(3);
    expect(h.renderer.render).toHaveBeenCalledTimes(1);
    expect(h.renderer.render).toHaveBeenCalledWith(replacement, rendering.camera);

    h.renderer.render.mockClear();
    expect(rendering.setAuthoringSceneMode(replacement, 'hidden')).toBe(true);
    expect(rendering.setAuthoringSceneMode(overlay, 'hidden')).toBe(true);
    rendering.render(3);
    expect(h.renderer.render).toHaveBeenCalledTimes(1);
    expect(h.renderer.render).toHaveBeenCalledWith(scene, rendering.camera);

    expect(rendering.setAuthoringSceneMode(replacement, 'overlay')).toBe(true);
    expect(rendering.removeAuthoringScene(replacement)).toBe(true);
    expect(rendering.removeAuthoringScene(overlay)).toBe(true);
  });

  it('keeps Visual Decoration outside World Entity identity', () => {
    const h = createHarness();
    const scene = new THREE.Scene();
    const rendering = new RenderingSystem({
      container:h.container,
      scene,
      rendererFactory:h.rendererFactory,
      controlsFactory:h.controlsFactory
    });
    const helper = new THREE.Group();

    expect(rendering.addDecoration(helper)).toBe(helper);
    expect(helper.parent).toBe(rendering.decorationRoot);
    expect(helper.userData.visualDecoration).toBe(true);
    expect(scene.children).toContain(rendering.decorationRoot);
    expect(rendering.removeDecoration(helper)).toBe(true);
    expect(helper.parent).toBeNull();

    const entity = new THREE.Group();
    entity.userData.instanceId = 'cup_01';
    expect(() => rendering.addDecoration(entity)).toThrowError(/World Entity/);
  });
});

it('switches to an independent creative camera and restores the navigation view without changing either pose',async()=>{
  const h=createHarness(),scene=new THREE.Scene();
  const rendering=new RenderingSystem({container:h.container,scene,rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory});
  await rendering.init();
  rendering.camera.position.set(9,8,7);
  const creative=new THREE.PerspectiveCamera(38,16/9,.1,200);
  creative.position.set(4,3,2);
  const decoration=new THREE.Group();rendering.addDecoration(decoration);
  rendering.setPresentation({camera:{},lights:[]},creative);
  expect(rendering.setCreativeView(true)).toBe(true);
  h.renderer.render.mockImplementationOnce((renderedScene,camera)=>{
    expect(renderedScene).toBe(scene);
    expect(camera).not.toBe(creative);
    expect(camera.position.toArray()).toEqual([4,3,2]);
    expect(camera.aspect).toBe(2);
    expect(rendering.decorationRoot.visible).toBe(false);
  });
  rendering.render();
  expect(creative.aspect).toBe(16/9);
  expect(rendering.camera.position.toArray()).toEqual([9,8,7]);
  expect(rendering.decorationRoot.visible).toBe(true);
  rendering.setPresentation(null,null);
  expect(rendering.creativeView).toBe(false);
  rendering.render();
  expect(h.renderer.render).toHaveBeenLastCalledWith(scene,rendering.camera);
  rendering.dispose();
});

it('reuses the environment loader for a saved HDRI override and ignores stale requests',async()=>{
  const h=createHarness(),scene=new THREE.Scene();
  const pending=[];
  const environmentLoader={loadAsync:vi.fn(url=>new Promise(resolve=>pending.push({url,resolve})))};
  const rendering=new RenderingSystem({container:h.container,scene,rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory,environmentLoader});
  await rendering.init();
  rendering.applyEnvironment({rendering:{background:0x123456,ibl:{url:'base.hdr',intensity:.8}}});
  rendering.setPresentation({environment:{preset:'courtyard',intensity:2,background:true}},null);
  const active=new THREE.Texture();active.dispose=vi.fn();
  const obsolete=new THREE.Texture();obsolete.dispose=vi.fn();
  expect(pending[1].url).toContain('courtyard_1k.hdr');
  pending[1].resolve(active);await rendering.environmentTask;
  pending[0].resolve(obsolete);await Promise.resolve();
  expect(obsolete.dispose).toHaveBeenCalledOnce();
  expect(scene.environment).toBe(active);expect(scene.background).toBe(active);expect(scene.environmentIntensity).toBe(2);
  rendering.setPresentation({environment:{preset:'none',intensity:1,background:false}},null);
  expect(active.dispose).toHaveBeenCalledOnce();expect(scene.environment).toBeNull();
  expect(scene.background.getHex()).toBe(0x123456);
  rendering.setPresentation(null,null);
  expect(pending[2].url).toBe('base.hdr');
  const restored=new THREE.Texture();pending[2].resolve(restored);await rendering.environmentTask;
  expect(scene.environmentIntensity).toBe(.8);
  rendering.dispose();
});

it('uses the same high-fidelity pass in creative view, preserves decoration visibility and returns to the navigation camera',async()=>{
 const h=createHarness(),scene=new THREE.Scene();h.renderer.backend={isWebGPUBackend:true,trackTimestamp:false};
 const active=new THREE.PerspectiveCamera(),postFx={enabled:true,prepareCamera:vi.fn(source=>{active.copy(source);return active;}),render:vi.fn(),dispose:vi.fn()};
 const rendering=new RenderingSystem({container:h.container,scene,rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory,postFxFactory:()=>postFx});
 try{
  await rendering.init();
  rendering.camera.position.set(1,2,3);
  const authored=new THREE.PerspectiveCamera(27,1,.1,200);authored.position.set(4,5,6);
  rendering.setPresentation({},authored);rendering.setCreativeView(true);
  postFx.render.mockImplementationOnce(camera=>{expect(camera).toBe(active);expect(camera.position.toArray()).toEqual([4,5,6]);expect(rendering.decorationRoot.visible).toBe(false);});
  rendering.render(1);
  expect(postFx.prepareCamera).toHaveBeenLastCalledWith(rendering.previewCamera);
  expect(rendering.diagnostics()).toMatchObject({renderPath:'postfx',view:'creative'});
  expect(rendering.decorationRoot.visible).toBe(true);expect(authored.aspect).toBe(1);expect(rendering.camera.position.toArray()).toEqual([1,2,3]);
  rendering.setCreativeView(false);rendering.render(2);
  expect(postFx.prepareCamera).toHaveBeenLastCalledWith(rendering.camera);
  expect(rendering.diagnostics()).toMatchObject({renderPath:'postfx',view:'navigation'});
  expect(h.renderer.render).not.toHaveBeenCalled();
 }finally{rendering.dispose();}
});

it('resets renderer workload once per world frame and keeps all postprocess draws in the sample',async()=>{
 const h=createHarness();h.renderer.info={autoReset:true,render:{drawCalls:0,triangles:0},reset:vi.fn(()=>{h.renderer.info.render.drawCalls=0;h.renderer.info.render.triangles=0;})};
 const postFx={enabled:true,render:vi.fn(()=>{h.renderer.info.render.drawCalls+=7;h.renderer.info.render.triangles+=42;}),dispose:vi.fn()};
 const r=new RenderingSystem({container:h.container,scene:new THREE.Scene(),rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory,postFxFactory:()=>postFx});
 try{await r.init();expect(h.renderer.info.autoReset).toBe(false);r.render(16);r.render(32);expect(h.renderer.info.reset).toHaveBeenCalledTimes(2);expect(r.diagnostics().workload).toMatchObject({drawCalls:7,triangles:42});}finally{r.dispose();}
});

it('changes live viewport quality without replacing the renderer or altering the camera aspect',async()=>{
  const h=createHarness();
  vi.stubGlobal('Image',class {});
  vi.stubGlobal('devicePixelRatio',2);
  const rendering=new RenderingSystem({container:h.container,scene:new THREE.Scene(),rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory});
  try{
    await rendering.init();
    expect(rendering.setPixelRatioScale(1.5)).toBe(true);
    expect(h.renderer.setPixelRatio).toHaveBeenLastCalledWith(3);
    expect(rendering.diagnostics().resolution.renderScale).toBe(1.5);
    expect(rendering.camera.aspect).toBe(2);
    expect(rendering.setPixelRatioScale(1.5)).toBe(false);
    expect(()=>rendering.setPixelRatioScale(NaN)).toThrow(RangeError);
    expect(rendering.setPixelRatioScale(1)).toBe(true);
    expect(h.renderer.setPixelRatio).toHaveBeenLastCalledWith(2);
    expect(h.rendererFactory).toHaveBeenCalledTimes(1);
  }finally{rendering.dispose();vi.unstubAllGlobals();}
});

it('keeps the original asynchronous disposal completion when called more than once',async()=>{
  const h=createHarness();let release;
  h.renderer.dispose.mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
  const rendering=new RenderingSystem({container:h.container,scene:new THREE.Scene(),rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory});
  await rendering.init();
  try {
    rendering.dispose();
    const original=rendering.disposal;
    rendering.dispose();
    expect(rendering.disposal).toBe(original);
    expect(h.renderer.dispose).toHaveBeenCalledOnce();
  } finally {release();await rendering.disposal;}
});

it('releases the canvas, controls and renderer even if one resource disposer throws',async()=>{
  const h=createHarness();
  const observer={observe:vi.fn(),disconnect:vi.fn()};
  const rendering=new RenderingSystem({container:h.container,scene:new THREE.Scene(),rendererFactory:h.rendererFactory,controlsFactory:h.controlsFactory,ResizeObserverClass:class {constructor(){return observer;}}});
  await rendering.init();
  const broken=vi.fn(()=>{throw Error('CHUNK_DISPOSE_FAILED');});
  rendering.visualChunks={dispose:broken};
  expect(()=>rendering.dispose()).toThrow(/disposal failed/i);
  await rendering.disposal;
  expect(broken).toHaveBeenCalledOnce();
  expect(observer.disconnect).toHaveBeenCalledOnce();
  expect(h.controls.dispose).toHaveBeenCalledOnce();
  expect(h.domElement.remove).toHaveBeenCalledOnce();
  expect(h.renderer.dispose).toHaveBeenCalledOnce();
  expect(rendering.renderer).toBeNull();
});

it('never republishes a renderer initialized after its RenderingSystem was disposed',async()=>{
  const h=createHarness();let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const rendering=new RenderingSystem({container:h.container,scene:new THREE.Scene(),rendererFactory:()=>pending,controlsFactory:h.controlsFactory});
  const outcome=rendering.init().then(value=>({value}),error=>({error}));
  rendering.dispose();
  release({renderer:h.renderer,info:{backend:'webgl2'}});
  expect(await outcome).toMatchObject({error:{code:'RENDERING_DISPOSED'}});
  await rendering.disposal;
  expect(h.container.appendChild).not.toHaveBeenCalled();
  expect(h.renderer.dispose).toHaveBeenCalledOnce();
  expect(rendering.renderer).toBeNull();
});

it('updates managed Gaussian payload diagnostics when compact residency changes',()=>{
 const host={generatedVisualState:{payloadBytes:512},generatedVisual:{update:()=>({activeSplats:8,sourceSplats:64,payloadBytes:832})}};
 RenderingSystem.prototype.updateGaussianLod.call(host,{});
 expect(host.generatedVisualState).toMatchObject({payloadBytes:832,splatCount:8,sampled:true});
});
