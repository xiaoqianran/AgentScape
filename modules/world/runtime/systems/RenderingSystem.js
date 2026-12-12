import { prepareTextureUploads } from '../../../rendering/prepareTextureUploads.js';
import { GpuMeshlets, MAX_MESHLET_EXTRA_BYTES } from '../../../rendering/GpuMeshlets.js';
import { GpuStaticInstances } from '../../../rendering/GpuStaticInstances.js';
import { nativePixelRatio, drawingBufferLimits, worldPixelRatio, resizeDrawingBuffer } from '../../../rendering/viewportPixelRatio.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { captureStill,captureWebGpuStill } from '../../../rendering/captureStill.js';
import { createRenderer, disposeOwnedRenderer } from '../../../rendering/createRenderer.js';
import { notifyObserver } from '../../../../foundation/notifyObserver.js';
import { RendererProbe } from '../../../rendering/RendererProbe.js';
import { WebGpuPostFxPipeline } from '../../../rendering/WebGpuPostFxPipeline.js';
import { loadGaussianSplatVisual } from '../../../rendering/loadGaussianSplatVisual.js';
import { applyGeneratedWorldObjectTransform } from '../../generated/GeneratedWorldCoordinates.js';
import { PRESENTATION_HDRI_PRESETS } from '../ScenePresentation.js';
import { resolveStylePack } from '../../../rendering/style/StylePack.js';

export class RenderingSystem {
  attachStyleSystem(styles) { this.styleSystem = styles; }
  serializeStyle() { return this.styleSystem?.export() || null; }
  validateStyle(input) { return input == null ? null : resolveStylePack(input); }
  async restoreStyle(input) {
    if (!this.styleSystem) { if (input) throw new Error('STYLE_UNAVAILABLE'); return; }
    if (input) { await this.ensureRenderer(); return this.styleSystem.set(input); }
    this.styleSystem.clear();
  }
  constructor({
    container,
    scene,
    events = null,
    rendererFactory = createRenderer,
    rendererMode = 'auto',
    rendererTiming = false,
    pixelRatioScale = 1,
    ResizeObserverClass = globalThis.ResizeObserver,
    controlsFactory = (camera, domElement) => new OrbitControls(camera, domElement),
    environmentLoader = new HDRLoader(),
    postFxFactory = (options) => new WebGpuPostFxPipeline(options),
    postFxOptions = {},
    generatedVisualLoader = loadGaussianSplatVisual,
    onDeviceLost = null,
    onError = null,
    authoringStage = true,
    deferRenderer = false,
    canvasFactory = () => document.createElement('canvas')
  } = {}) {
    if (!container) throw new TypeError('RenderingSystem requires a container');
    if (!scene) throw new TypeError('RenderingSystem requires a scene');
    if (typeof rendererFactory !== 'function') throw new TypeError('RenderingSystem rendererFactory must be a function');
    if (typeof controlsFactory !== 'function') throw new TypeError('RenderingSystem controlsFactory must be a function');
    if (!environmentLoader || typeof environmentLoader.loadAsync !== 'function') throw new TypeError('RenderingSystem requires an environment loader');
    if (typeof postFxFactory !== 'function') throw new TypeError('RenderingSystem postFxFactory must be a function');
    if (typeof generatedVisualLoader !== 'function') throw new TypeError('RenderingSystem generatedVisualLoader must be a function');
    if (!Number.isFinite(pixelRatioScale) || pixelRatioScale < 0.5 || pixelRatioScale > 2)
      throw new RangeError('RenderingSystem pixelRatioScale must be between 0.5 and 2');

    this.container = container;
    this.scene = scene;
    this.events = events;
    this.rendererFactory = rendererFactory;
    this.rendererMode = rendererMode;
    this.rendererTiming = Boolean(rendererTiming);
    this.pixelRatioScale = pixelRatioScale;
    this.ResizeObserverClass = ResizeObserverClass;
    this.controlsFactory = controlsFactory;
    this.environmentLoader = environmentLoader;
    this.postFxFactory = postFxFactory;
    this.postFxOptions = postFxOptions;
    this.generatedVisualLoader = generatedVisualLoader;
    this.onDeviceLost = typeof onDeviceLost === 'function' ? onDeviceLost : null;
    this.onError = typeof onError === 'function' ? onError : null;
    this.camera = null;
    this.renderer = null;
    this.deferRenderer = deferRenderer === true;
    this.canvasFactory = canvasFactory;
    this.surfaceElement = null;
    this.rendererReady = false;
    this.rendererInitializing = null;
    this.pendingEnvironment = null;
    this.disposed = false;
    this.initializing = null;
    this.controls = null;
    this.info = null;
    this.probe = null;
    this.environmentTexture = null;
    this.environmentVersion = 0;
    this.visualEnvironment = null;
    this.gpuStaticInstances = null;
    this.gpuMeshlets = null;
    this.lightingVersion = 0;
    this.baseLighting = null;
    this.presentationLighting = null;
    this.lightingStatus = "none";
    this.creativeCamera = null;
    this.creativeView = false;
    this.environmentTask = Promise.resolve(false);
    this.postFx = null;
    this.generatedVisual = null;
    this.generatedVisualAbort = null;
    this.generatedVisualState = { status:'none', format:null, splatCount:0 };
    this.resizeObserver = null;
    this.resizeWidth = 0;
    this.resizeHeight = 0;
    this.resizeDevicePixelRatio = null;
    this.drawingBufferLimits = null;
    this.postFxFailure = null;
    this.visualTask = Promise.resolve(false);
    this.decorationRoot = new THREE.Group();
    this.decorationRoot.name = '$visual-decorations';
    this.decorationRoot.userData.visualDecorationRoot = true;
    this.authoringScenes = new Map();
    this.authoringStageEnabled = authoringStage !== false;
    this.authoringStage = null;
  }

  // A tiny editor-like ground reference for empty draft worlds. Rendered only
  // while a replacement authoring scene is active and has no content yet, so a
  // brand-new draft does not read as a broken black viewport. Never enters the
  // authoring document (it lives in its own Scene).
  ensureAuthoringStage() {
    if (this.authoringStage) return this.authoringStage;
    const stage = new THREE.Scene();
    stage.name = '$authoring-stage';
    stage.add(new THREE.GridHelper(24, 24, 0x8e909b, 0x303446));
    this.authoringStage = stage;
    return stage;
  }

  addDecoration(object) {
    if (!object?.isObject3D) throw new TypeError('Visual decoration must be an Object3D');
    if (object.userData?.instanceId) {
      const error = new TypeError('World Entity cannot be attached as Visual Decoration');
      error.code = 'WORLD_ENTITY_AS_DECORATION';
      throw error;
    }
    object.userData ||= {};
    object.userData.visualDecoration = true;
    if (this.decorationRoot.parent !== this.scene) this.scene.add(this.decorationRoot);
    this.decorationRoot.add(object);
    return object;
  }

  removeDecoration(object) {
    if (!object?.isObject3D || object.parent !== this.decorationRoot) return false;
    this.decorationRoot.remove(object);
    return true;
  }

  addAuthoringScene(scene, { mode = 'overlay' } = {}) {
    if (!scene?.isScene) throw new TypeError('Authoring presentation requires a THREE.Scene');
    if (!['hidden', 'overlay', 'replace'].includes(mode)) throw new TypeError(`Unsupported authoring scene mode: ${mode}`);
    this.authoringScenes.set(scene, mode);
    return scene;
  }

  setAuthoringSceneMode(scene, mode = 'overlay') {
    if (!this.authoringScenes.has(scene)) return false;
    if (!['hidden', 'overlay', 'replace'].includes(mode)) throw new TypeError(`Unsupported authoring scene mode: ${mode}`);
    this.authoringScenes.set(scene, mode);
    return true;
  }

  removeAuthoringScene(scene) {
    if(this.authoringSelection?.root===scene)this.setAuthoringSelection(null,null);
    return this.authoringScenes.delete(scene);
  }

  replacementScene() {
    let active=null;
    for(const [scene,mode] of this.authoringScenes)if(mode==='replace')active=scene;
    return active;
  }

  setAuthoringSelection(root,object) {
    this.authoringSelection=object ? {root,object} : null;
  }

  renderAuthoringSelection(replacement) {
    if(!this.authoringSelection)return;
    const {root,object}=this.authoringSelection;
    if(replacement ? root!==replacement : this.authoringScenes.get(root)!=='overlay')return;
    if(!this.selectionLayer){
      // Keep editor-only geometry out of the draft hierarchy, raycasts and exports.
      const scene=new THREE.Scene();
      const frame=new THREE.Box3Helper(new THREE.Box3(),0x79ecff);
      Object.assign(frame.material,{depthTest:false,depthWrite:false,transparent:true,opacity:.95});
      const corners=new THREE.Points(frame.geometry,new THREE.PointsMaterial({
        size:5,sizeAttenuation:false,color:0xffffff,depthTest:false,depthWrite:false,toneMapped:false
      }));
      frame.add(corners);
      scene.add(frame);
      this.selectionLayer={scene,frame,corners};
    }
    const {scene,frame}=this.selectionLayer;
    frame.box.setFromObject(object);
    if(frame.box.isEmpty()){
      // Lights and empty groups have a transform but no mesh bounds.
      object.getWorldPosition(frame.position);
      frame.box.set(frame.position,frame.position).expandByScalar(.12);
    }else frame.box.expandByScalar(.015);
    const autoClear=this.renderer.autoClear;
    this.renderer.autoClear=false;
    try {this.renderer.render(scene,this.camera);}
    finally {this.renderer.autoClear=autoClear;}
  }

  init() {
    if (this.disposed) return Promise.reject(Object.assign(new Error('RENDERING_DISPOSED'), {code:'RENDERING_DISPOSED'}));
    if (this.initializing) return this.initializing;
    this.initializing = this.initialize().finally(() => { this.initializing = null; });
    return this.initializing;
  }

  async initialize() {
    this.camera ||= new THREE.PerspectiveCamera(45, 1, 0.05, 120);
    if(this.deferRenderer && !this.rendererReady){
      this.prepareViewport(this.canvasFactory());
      return this;
    }
    await this.ensureRenderer();
    return this;
  }

  prepareViewport(element){
    if(this.surfaceElement)return;
    this.surfaceElement=element;
    this.container.appendChild(element);
    this.controls=this.controlsFactory(this.camera,element);
    this.controls.enableDamping=true;
    if(typeof this.ResizeObserverClass==='function'){
      this.resizeObserver=new this.ResizeObserverClass(()=>this.resize());
      this.resizeObserver.observe(this.container);
    }
  }

  ensureRenderer(){
    if(this.disposed)return Promise.reject(Object.assign(new Error('RENDERING_DISPOSED'),{code:'RENDERING_DISPOSED'}));
    if(this.rendererReady)return Promise.resolve(this);
    if(!this.rendererInitializing)this.rendererInitializing=this.initializeRenderer();
    return this.rendererInitializing;
  }

  async initializeRenderer() {
    const result = await this.rendererFactory({
      mode: this.rendererMode,
      antialias: true,
      alpha: false,
      trackTimestamp: this.rendererTiming,
      ...(this.surfaceElement ? {canvas:this.surfaceElement} : {})
    });

    if (this.disposed) {
      await disposeOwnedRenderer(result.renderer);
      throw Object.assign(new Error('RENDERING_DISPOSED'), {code:'RENDERING_DISPOSED'});
    }
    if(this.surfaceElement && result.renderer.domElement!==this.surfaceElement){
      await disposeOwnedRenderer(result.renderer);
      throw new Error('RENDERER_SURFACE_MISMATCH');
    }
    this.renderer = result.renderer;
    // This host submits all passes in one explicit render call. Count the
    // whole world frame, not the last postprocess draw or a later RAF reset.
    if(typeof this.renderer.info?.reset==='function')this.renderer.info.autoReset=false;
    this.drawingBufferLimits = drawingBufferLimits(this.renderer);
    this.info = result.info;
    this.probe = new RendererProbe(this.renderer, {
      requestedMode: this.rendererMode,
      onDeviceLost: (detail) => {
        this.onDeviceLost?.(detail);
        this.events?.emit?.('renderer.device-lost', detail);
      },
      onError: (detail) => {
        this.onError?.(detail);
        this.events?.emit?.('renderer.error', detail);
      }
    });

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.prepareViewport(this.renderer.domElement);

    this.postFx = this.postFxFactory({
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      options: this.postFxOptions,
      deferBuild:true
    });

    this.resize();
    const environment=this.pendingEnvironment;
    this.pendingEnvironment=null;
    if(environment)this.applyGpuEnvironment(environment);
    this.events?.emit('renderer.activated',{renderer:this.renderer});
    const style=this.styleSystem?.export?.();
    if(style && this.deferRenderer)await this.styleSystem.set(style);
    if(this.disposed)throw Object.assign(new Error('RENDERING_DISPOSED'),{code:'RENDERING_DISPOSED'});
    this.rendererReady=true;
    return this;
  }

  applyEnvironment(environment = {}) {
    const rendering=environment.rendering || {};
    const background=rendering.background ?? 0x080b10;
    this.scene.background=new THREE.Color(background);
    const fog=rendering.fog || {color:background,near:22,far:58};
    this.scene.fog=fog.isFogExp2 ? fog : fog.type==='exp2' ? new THREE.FogExp2(fog.color,fog.density) : new THREE.Fog(fog.color,fog.near,fog.far);
    const camera=environment.camera || {};
    if(Number.isFinite(camera.far)){
      this.camera.far=camera.far;
      this.camera.updateProjectionMatrix();
    }
    if(Array.isArray(camera.position))this.camera.position.fromArray(camera.position);
    if(Array.isArray(camera.target))this.controls.target.fromArray(camera.target);
    this.controls.update();
    this.baseLighting={ibl:rendering.ibl,background};
    if(!this.renderer){
      this.pendingEnvironment=environment;
      return true;
    }
    return this.applyGpuEnvironment(environment);
  }

  applyGpuEnvironment(environment) {
    this.postFx?.resetTemporalHistory?.();
    this.visualEnvironment=environment.updateVisualResidency?environment:null;
    this.gpuStaticInstances?.dispose();
    this.gpuStaticInstances=environment.gpuDrivenBatches?.length
      ?new GpuStaticInstances(this.renderer,environment.gpuDrivenBatches,error=>this.events?.emit?.('renderer.gpu-static-error',{message:String(error?.message??error)}))
      :null;
    this.gpuMeshlets?.dispose();
    this.gpuMeshlets=environment.gpuMeshletMeshes?.length||environment.gpuOccluders?.length
      ?new GpuMeshlets(this.renderer,environment.gpuMeshletMeshes??[],environment.gpuOccluders??[],
        error=>this.events?.emit?.('renderer.gpu-meshlet-error',{message:String(error?.message??error)}),
        {compactIndices:environment.gpuMeshletCompaction??'auto'})
      :null;
    const version = ++this.environmentVersion;
    this.releaseEnvironmentTexture();
    this.releaseGeneratedVisual();

    this.visualChunks?.dispose();
    const reservedMeshletBytes=this.gpuMeshlets?.reservedBytes??0;
    this.visualChunks = environment.createVisualChunks?.(this.scene, (tile, error) =>
      this.events?.emit?.('renderer.visual-chunk-error', { id: tile.id, message: error.message }),
      {renderer:this.renderer,...(reservedMeshletBytes?{meshletBudget:MAX_MESHLET_EXTRA_BYTES-reservedMeshletBytes}:{})});

    const rendering = environment.rendering || {};
    this.renderer.toneMappingExposure = rendering.exposure ?? 1.1;
    try{
      if(this.postFx?.configureAtmosphere)this.postFx.configureAtmosphere({clouds:rendering.volumetricClouds??null,lightShafts:rendering.lightShafts??null});
      else this.postFx?.configureClouds?.(rendering.volumetricClouds??null);
    }
    catch(error){this.disablePostFx(error);}

    this.refreshEnvironmentLighting();
    this.visualTask = environment.generated?.visual
      ? this.loadGeneratedVisual(environment, version)
      : Promise.resolve(false);
    return true;
  }

  async loadGeneratedVisual(environment, version) {
    const visual = environment.generated?.visual;
    if (!visual) return false;
    const format = String(visual.format || visual.source?.format || '').toLowerCase();
    if (format !== 'spz' && format !== 'gaussian-pages') return false;
    if (this.renderer?.backend?.isWebGPUBackend !== true) {
      visual.status = 'unsupported-backend';
      this.generatedVisualState = { status:'unsupported-backend', format, splatCount:0 };
      return false;
    }

    const abort=new AbortController();
    this.generatedVisualAbort=abort;
    visual.status = 'loading';
    this.generatedVisualState = { status:'loading', format, splatCount:0 };
    try {
      const loaded = await this.generatedVisualLoader({ source:visual.source || visual, renderer:this.renderer, signal:abort.signal });
      if (version !== this.environmentVersion || !this.renderer) {
        loaded?.dispose?.();
        return false;
      }
      if (!loaded?.object?.isObject3D) throw new TypeError('Generated visual loader must return an Object3D');
      applyGeneratedWorldObjectTransform(
        loaded.object,
        environment.generated.coordinateSystem || 'y-up',
        environment.generated.metersPerUnit ?? 1
      );
      environment.root?.add?.(loaded.object);
      const fallbackMaterial = environment.floor?.material || null;
      if (fallbackMaterial) fallbackMaterial.visible = false;
      this.generatedVisual = { ...loaded, root:environment.root || null, fallbackMaterial };
      visual.status = 'ready';
      this.generatedVisualState = {
        status:'ready',
        format:loaded.format || format,
        splatCount:loaded.splatCount || 0,
        sourceSplatCount:loaded.sourceSplatCount || loaded.splatCount || 0,
        sampled:Boolean(loaded.sampled),
          ...(loaded.lod?{lod:loaded.lod}:{}),
        ...(Number.isFinite(loaded.payloadBytes)?{payloadBytes:loaded.payloadBytes}:{})
      };
      this.events?.emit?.('renderer.generated-visual-ready', {
        format:this.generatedVisualState.format,
        splatCount:this.generatedVisualState.splatCount,
        sourceSplatCount:this.generatedVisualState.sourceSplatCount,
        sampled:this.generatedVisualState.sampled
      });
      return true;
    } catch (error) {
      if (version === this.environmentVersion && this.renderer) {
        visual.status = 'failed';
        const message=error instanceof Error ? error.message : String(error);
        this.generatedVisualState = { status:'failed', format, splatCount:0, message,
          ...(error?.code?{code:error.code}:{}),
          ...(Number.isFinite(error?.sourceSplatCount)?{sourceSplatCount:error.sourceSplatCount}:{}),
          ...(Number.isFinite(error?.deviceCapacity)?{deviceCapacity:error.deviceCapacity}:{}) };
        this.events?.emit?.('renderer.generated-visual-error', { format, message });
      }
      return false;
    } finally {
      if(this.generatedVisualAbort===abort)this.generatedVisualAbort=null;
    }
  }

  releaseGeneratedVisual() {
    this.generatedVisualAbort?.abort();
    this.generatedVisualAbort=null;
    const visual = this.generatedVisual;
    if (visual?.object?.parent) visual.object.parent.remove(visual.object);
    visual?.dispose?.();
    if (visual?.fallbackMaterial) visual.fallbackMaterial.visible = true;
    this.generatedVisual = null;
    this.generatedVisualState = { status:'none', format:null, splatCount:0 };
  }

  setPresentation(state,camera) {
    this.creativeCamera=camera;
    this.previewCamera=camera?.clone()??null;
    if(!camera)this.creativeView=false;
    const next=state?.environment??null;
    if(JSON.stringify(next)!==JSON.stringify(this.presentationLighting)){
      this.presentationLighting=next;
      if(this.renderer&&this.baseLighting)this.refreshEnvironmentLighting();
    }
  }

  refreshEnvironmentLighting(){
    const version=++this.lightingVersion;
    this.releaseEnvironmentTexture();
    const base=this.baseLighting||{};
    this.scene.background=new THREE.Color(base.background??0x080b10);
    this.scene.backgroundIntensity=1;
    this.scene.environmentIntensity=1;
    const selected=this.presentationLighting;
    const ibl=selected?(selected.preset==='none'?null:{
      url:PRESENTATION_HDRI_PRESETS[selected.preset],intensity:selected.intensity,
      background:selected.background
    }):base.ibl;
    this.setLightingStatus(ibl?.url?'loading':'none');
    this.environmentTask=ibl?.url?this.loadEnvironmentTexture(ibl,version):Promise.resolve(false);
    return this.environmentTask;
  }

  setLightingStatus(status){
    this.lightingStatus=status;
    this.events?.emit?.('renderer.environment-status',{status});
  }

  setCreativeView(enabled){
    this.creativeView=Boolean(enabled&&this.creativeCamera);
    return this.creativeView;
  }

  async captureStill(longEdge=1920,{excludedRoot}={}){
    if(this.warmupTask)throw new Error('RENDERER_WARMUP_BUSY');
    if(this.stillCapturePending)throw new Error('STILL_CAPTURE_BUSY');
    this.stillCapturePending=true;
    try{await this.ensureRenderer();}catch(error){this.stillCapturePending=false;throw error;}
    const version=this.lightingVersion,environmentVersion=this.environmentVersion,renderer=this.renderer;
    const validate=()=>{
      if(!renderer||this.renderer!==renderer)throw new Error('RENDERER_UNAVAILABLE');
      if(version!==this.lightingVersion||environmentVersion!==this.environmentVersion)throw new Error('STILL_LIGHTING_CHANGED');
      if(this.lightingStatus==="failed"&&this.presentationLighting)throw new Error("STILL_HDRI_LOAD_FAILED");
      if(this.generatedVisual||this.visualChunks)throw new Error('STILL_GENERATED_VISUAL_UNSUPPORTED');
      if([...this.authoringScenes.values()].includes('replace')||[...this.authoringScenes].some(([scene,mode])=>mode==='overlay'&&scene.children.length))
        throw new Error('STILL_AUTHORING_SCENE_UNSUPPORTED');
    };
    try{
      await this.environmentTask;
      validate();
      const camera=this.creativeCamera||this.camera;
      this.visualEnvironment?.updateVisualResidency(camera,{complete:true});
      const options={scene:this.scene,camera,decoration:this.decorationRoot,excludedRoot,longEdge};
      if(renderer.backend?.isWebGPUBackend===true)
        return await captureWebGpuStill({...options,renderer,postFx:this.postFx,validate});
      return await captureStill({...options,exposure:renderer.toneMappingExposure});
    }finally{this.stillCapturePending=false;}
  }

  async loadEnvironmentTexture(ibl, version) {
    try {
      const texture = await this.environmentLoader.loadAsync(ibl.url);
      if (version !== this.lightingVersion || !this.renderer) {
        texture.dispose?.();
        return false;
      }
      texture.mapping = THREE.EquirectangularReflectionMapping;
      this.environmentTexture = texture;
      this.scene.environment = texture;
      this.scene.environmentIntensity = Number.isFinite(ibl.intensity) ? ibl.intensity : 1;
      if (ibl.background === true) {
        this.scene.background = texture;
        if (Number.isFinite(ibl.backgroundIntensity)) this.scene.backgroundIntensity = ibl.backgroundIntensity;
      }
      this.setLightingStatus("ready");
      return true;
    } catch (error) {
      if (version === this.lightingVersion && this.renderer) {
        this.setLightingStatus('failed');
        this.events?.emit?.('renderer.environment-error', {
          url: ibl.url,
          message: error instanceof Error ? error.message : String(error)
        });
      }
      return false;
    }
  }
  releaseEnvironmentTexture() {
    const texture = this.environmentTexture;
    if (!texture) return;
    if (this.scene.environment === texture) this.scene.environment = null;
    if (this.scene.background === texture) this.scene.background = null;
    texture.dispose?.();
    this.environmentTexture = null;
  }

  viewport() {
    if (!this.camera || !this.surfaceElement || !this.controls) return null;
    return { camera:this.camera, element:this.surfaceElement, controls:this.controls };
  }

  viewPose() {
    if (!this.camera) return null;
    this.viewPoseState ||= { position:[0,0,0], rotation:[0,0,0,1] };
    this.camera.position.toArray(this.viewPoseState.position);
    this.camera.quaternion.toArray(this.viewPoseState.rotation);
    return this.viewPoseState;
  }

  cameraState() {
    if (!this.camera || !this.controls) return null;
    return { position:this.camera.position.toArray(), target:this.controls.target.toArray() };
  }

  applyCameraState(state = {}) {
    if (!this.camera || !this.controls) return false;
    if (Array.isArray(state.position) && state.position.length === 3) this.camera.position.fromArray(state.position);
    if (Array.isArray(state.target) && state.target.length === 3) this.controls.target.fromArray(state.target);
    this.controls.update();
    return true;
  }

  update() {
    // A disabled control rig must not overwrite a camera pose owned by another controller.
    if (this.controls?.enabled === false) return;
    this.controls?.update();
  }

  renderWorld(camera,draw,{occlusion=false}={}) {
    const render=hiz=>{
      const renderChunks=()=>this.visualChunks?.render?this.visualChunks.render(camera,draw,{hiz}):draw();
      return this.gpuStaticInstances?this.gpuStaticInstances.render(camera,renderChunks,{hiz}):renderChunks();
    };
    return this.gpuMeshlets?this.gpuMeshlets.render(camera,render,{occlusion,
      externalCandidates:Boolean(this.gpuStaticInstances?.batches.some(b=>!b.disposed)||this.visualChunks?.hasMeshletCandidates?.())}):render(null);
  }

  renderPostprocessedWorld(camera){
    try{
      const active=this.postFx.prepareCamera?.(camera)??camera;
      this.postFx.ensureGraph?.();
      // Meshlet frustum culling uses a conservative envelope of the
      // complete TAA subpixel sequence. Experimental opt-in only until
      // temporal pixel equivalence is established; Hi-Z/instances stay native.
      if(this.postFx.options?.antialias==='taa'){
        const guard=this.postFx.options.temporalMeshlets===true?this.postFx.getTemporalCullCamera?.(camera):null;
        const draw=()=>this.postFx.render(camera);
        if(guard){
          const renderChunks=()=>this.visualChunks?.render?this.visualChunks.render(guard,draw):draw();
          if(this.gpuMeshlets)this.gpuMeshlets.render(guard,renderChunks);else renderChunks();
        }else draw();
        this.lastRenderPath='postfx';return;
      }
      this.renderWorld(active,()=>this.postFx.render(active),{
        occlusion:this.postFx instanceof WebGpuPostFxPipeline&&this.postFx.scenePass?.options?.samples===0
          &&this.postFx.scenePass.getResolutionScale()===1
      });
      this.lastRenderPath='postfx';
    }catch(error){
      this.disablePostFx(error);
      this.renderWorld(camera,()=>this.renderer.render(this.scene,camera));
      this.lastRenderPath='direct';
    }
  }

  // Opt-in experimental precompile: only the actual upcoming render path.
  // Never call this while another renderer operation is submitting frames.
  async warmupFirstFrame({textures=false,compile=true}={}){
    const renderer=this.renderer;
    if(this.disposed||!this.rendererReady||renderer?.backend?.isWebGPUBackend!==true||(compile&&typeof renderer.compileAsync!=='function'))return {status:'skipped'};
    if(this.warmupTask)return this.warmupTask;
    if(this.stillCapturePending||this.creativeView||this.generatedVisual||this.visualChunks||this.gpuMeshlets||this.gpuStaticInstances||this.visualEnvironment)return {status:'skipped'};
    const started=performance.now();
    const version=this.environmentVersion;
    const snapshot={target:renderer.getRenderTarget(),mrt:renderer.getMRT(),context:renderer.contextNode};
    const work=async()=>{
      try{
        const replacement=this.replacementScene();
        const uploads=textures?await prepareTextureUploads(renderer,replacement||this.scene,this.camera,{isCurrent:()=>!this.disposed&&this.environmentVersion===version&&this.renderer===renderer}):null;
        if(uploads?.status==='stale')return {status:'stale',uploads};
        if(!compile)return {status:'ready',uploads,elapsedMs:performance.now()-started};
        const overlays=[...this.authoringScenes].filter(([scene,mode])=>mode==='overlay'&&scene.children.length);
        if(!replacement&&this.postFx?.enabled&&!overlays.length){
          const fx=this.postFx;
          fx.prepareCamera(this.camera);
          fx.ensureGraph();
          // Public PassNode.compileAsync uses the correct offscreen MRT.
          const pass=fx.scenePass;
          if(!pass?.compileAsync)return {status:'skipped'};
          pass.setup({renderer});
          await pass.compileAsync(renderer);
        }else{
          await renderer.compileAsync(replacement||this.scene,this.camera);
          for(const [scene] of overlays)if(!replacement)await renderer.compileAsync(scene,this.camera);
        }
        if(this.disposed||this.environmentVersion!==version||this.renderer!==renderer)return {status:'stale'};
        return {status:'ready',uploads,elapsedMs:performance.now()-started};
      }catch(error){
        this.events?.emit?.('renderer.warmup-error',{message:String(error?.message??error)});
        return {status:'failed',elapsedMs:performance.now()-started};
      }finally{
        if(!this.disposed&&this.renderer===renderer){
          renderer.setRenderTarget(snapshot.target);
          renderer.setMRT(snapshot.mrt);
          renderer.contextNode=snapshot.context;
        }
      }
    };
    this.warmupTask=work().finally(()=>{this.warmupTask=null;});
    return this.warmupTask;
  }

  updateGaussianLod(camera){
    const visual=this.generatedVisual;
    if(!visual?.update)return;
    const lod=visual.update(camera);
    this.generatedVisualState={...this.generatedVisualState,lod,splatCount:lod.activeSplats,sampled:lod.activeSplats!==lod.sourceSplats,
      ...(Number.isFinite(lod.payloadBytes)?{payloadBytes:lod.payloadBytes}:{})};
  }

  render(timestamp = performance.now()) {
    if(!this.rendererReady||this.warmupTask)return;
    const started=performance.now();
    this.renderer.info?.reset?.();
    // Moving between displays can change DPR without changing CSS dimensions.
    if (nativePixelRatio() !== this.resizeDevicePixelRatio) this.resize();
    if(this.creativeView&&this.creativeCamera){
      // Never write the saved camera aspect or the navigation camera pose.
      const camera=this.previewCamera;
      if(camera.aspect!==this.camera.aspect){camera.aspect=this.camera.aspect;camera.updateProjectionMatrix();}
      this.updateGaussianLod(camera);
      this.visualEnvironment?.updateVisualResidency(camera);
      this.visualChunks?.update(camera.getWorldPosition(new THREE.Vector3()),{camera});
      const visible=this.decorationRoot.visible;this.decorationRoot.visible=false;
      try{
        if(this.postFx?.enabled)this.renderPostprocessedWorld(camera);
        else{this.renderWorld(camera,()=>this.renderer.render(this.scene,camera));this.lastRenderPath='direct';}
      }
      finally{this.decorationRoot.visible=visible;}
      this.probe?.afterRender(timestamp,performance.now()-started);
      return;
    }
    const entries = [...this.authoringScenes.entries()];
    const overlays = entries.filter(([scene, mode]) => mode === 'overlay' && scene.children.length > 0);
    const replacement = this.replacementScene();
    if(!replacement){
      this.updateGaussianLod(this.camera);
      this.visualEnvironment?.updateVisualResidency(this.camera);
      this.visualChunks?.update(this.camera.getWorldPosition(new THREE.Vector3()),{camera:this.camera});
    }
    if (replacement) {
      this.lastRenderPath='authoring-replace';
      this.renderer.render(replacement, this.camera);
      if (this.authoringStageEnabled && replacement.children.length === 0) {
        const stageAutoClear = this.renderer.autoClear;
        this.renderer.autoClear = false;
        try {
          this.renderer.render(this.ensureAuthoringStage(), this.camera);
        } finally {
          this.renderer.autoClear = stageAutoClear;
        }
      }
    } else if (this.postFx?.enabled && overlays.length === 0) {
      this.renderPostprocessedWorld(this.camera);
    } else {
      this.lastRenderPath=overlays.length?'authoring-overlay':'direct';
      this.renderWorld(this.camera,()=>this.renderer.render(this.scene, this.camera));
    }
    // RenderPipeline presents its own target to the canvas. A subsequent direct
    // render uses a different intermediate target and overwrites that output,
    // even with autoClear=false. Empty authoring scenes must not render at all;
    // populated overlays share the world's direct render path and depth buffer.
    if (!replacement && overlays.length > 0) {
      const autoClear = this.renderer.autoClear;
      this.renderer.autoClear = false;
      try {
        for (const [scene] of overlays) {
          this.renderer.render(scene, this.camera);
        }
      } finally {
        this.renderer.autoClear = autoClear;
      }
    }
    this.renderAuthoringSelection(replacement);
    this.probe?.afterRender(timestamp,performance.now()-started);
  }

  disablePostFx(error) {
    const diagnostics = this.postFx?.diagnostics?.() || null;
    this.postFx?.dispose?.();
    this.postFx = null;
    this.postFxFailure = {message:error instanceof Error ? error.message : String(error),postfx:diagnostics};
    this.events?.emit?.('renderer.postfx-error', this.postFxFailure);
  }

  /** Viewport quality only; world simulation and export resolution remain independent. */
  setPixelRatioScale(scale) {
    if (!Number.isFinite(scale) || scale < 0.5 || scale > 2) throw new RangeError('RenderingSystem pixelRatioScale must be between 0.5 and 2');
    if (scale === this.pixelRatioScale) return false;
    this.pixelRatioScale = scale;
    return this.resize();
  }

  resize() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height || !this.camera || !this.renderer) return false;
    const ratio = worldPixelRatio(width, height, this.pixelRatioScale, this.drawingBufferLimits);
    this.resizeDevicePixelRatio = nativePixelRatio();
    if (width === this.resizeWidth && height === this.resizeHeight && ratio === this.resizePixelRatio) return false;
    this.resizePixelRatio = ratio;
    this.resizeWidth = width;
    this.resizeHeight = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    resizeDrawingBuffer(this.renderer, width, height, ratio);
    return true;
  }

  diagnostics() {
    const base = this.probe?.snapshot?.() || this.info;
    if (!base) return this.deferRenderer&&!this.disposed ? {backend:'deferred',renderer:'DeferredRenderer',requestedMode:this.rendererMode} : base;
    return {
      ...base,
      resolution:{
        cssWidth:this.resizeWidth,
        cssHeight:this.resizeHeight,
        drawingBufferWidth:this.renderer?.domElement?.width ?? null,
        drawingBufferHeight:this.renderer?.domElement?.height ?? null,
        devicePixelRatio:this.resizeDevicePixelRatio,
        effectivePixelRatio:this.resizePixelRatio ?? null,
        renderScale:this.pixelRatioScale,
        pixelBudget:null,
        requestedPixelRatio:this.resizeDevicePixelRatio == null ? null : this.resizeDevicePixelRatio*this.pixelRatioScale,
        hardwareLimited:this.resizePixelRatio < this.resizeDevicePixelRatio*this.pixelRatioScale,
        maxWidth:Number.isFinite(this.drawingBufferLimits?.width) ? this.drawingBufferLimits.width : null,
        maxHeight:Number.isFinite(this.drawingBufferLimits?.height) ? this.drawingBufferLimits.height : null
      },
      postfx:this.postFx?.diagnostics?.() || { enabled:false, effects:[] },
      renderPath:this.lastRenderPath??'none',
      view:this.creativeView?'creative':'navigation',
      ...(this.postFxFailure?{postfxFailure:this.postFxFailure}:{}),
      generatedVisual:{...this.generatedVisualState},
      ...(this.gpuStaticInstances?{gpuStaticInstances:this.gpuStaticInstances.diagnostics()}:{}),
      ...(this.gpuMeshlets?{gpuMeshlets:this.gpuMeshlets.diagnostics()}:{}),
      ...(this.visualEnvironment?.visualPartition?{visualResidency:this.visualEnvironment.visualPartition.status()}: {}),
      ...(this.visualChunks?.status?{generatedVisualResidency:this.visualChunks.status()}: {})
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const errors = [];
    const release = operation => { try { operation(); } catch (error) { errors.push(error); } };
    const pendingInit = this.rendererInitializing || this.initializing;
    const surfaceElement=this.surfaceElement;
    const renderer = this.renderer;
    // Invalidate async publication before invoking potentially reentrant disposers.
    this.environmentVersion += 1;
    this.lightingVersion += 1;
    this.visualEnvironment = null;
    release(() => this.gpuStaticInstances?.dispose());
    this.gpuStaticInstances = null;
    release(() => this.gpuMeshlets?.dispose());
    this.gpuMeshlets = null;
    release(() => this.visualChunks?.dispose());
    this.visualChunks = null;
    release(() => this.styleSystem?.dispose());
    this.styleSystem = null;
    release(() => this.resizeObserver?.disconnect?.());
    this.resizeObserver = null;
    release(() => this.releaseEnvironmentTexture());
    this.environmentTexture = null;
    release(() => this.releaseGeneratedVisual());
    this.generatedVisual = null;
    release(() => this.postFx?.dispose?.());
    this.postFx = null;
    release(() => this.controls?.dispose?.());
    this.controls = null;
    if (this.authoringStage) {
      for (const child of this.authoringStage.children) release(() => child.geometry?.dispose?.());
      this.authoringStage = null;
    }
    release(() => this.probe?.dispose?.());
    this.probe = null;
    const backendDisposal = disposeOwnedRenderer(renderer);
    const pendingDisposal = pendingInit?.catch(error => {
      if (error?.code !== 'RENDERING_DISPOSED') throw error;
    });
    this.disposal = Promise.all([backendDisposal, pendingDisposal]).then(() => undefined);
    // Preserve a rejected completion receipt for explicit awaiters while
    // keeping synchronous Runtime disposal safe from unhandled rejections.
    this.disposal.catch(error => notifyObserver('Renderer disposal notification failed', () =>
      this.onError ? this.onError(error) : console.error('Renderer disposal failed', error)));
    release(() => surfaceElement?.remove?.());
    this.surfaceElement=null;
    this.pendingEnvironment=null;
    this.rendererReady=false;
    this.renderer = null;
    this.camera = null;
    this.info = null;
    this.authoringSelection=null;
    if(this.selectionLayer){
      release(()=>this.selectionLayer.corners.material.dispose());
      release(()=>this.selectionLayer.frame.dispose());
      this.selectionLayer=null;
    }
    this.authoringScenes.clear();
    if (errors.length) throw Object.assign(new AggregateError(errors,'Rendering disposal failed'), {code:'RENDERING_DISPOSAL_FAILED'});
  }
}
