import { rendererDiagnostics } from './createRenderer.js';

const WEBGPU_LIMIT_KEYS = Object.freeze([
  'maxTextureDimension2D',
  'maxBindGroups',
  'maxBufferSize',
  'maxUniformBufferBindingSize',
  'maxStorageBufferBindingSize',
  'maxComputeWorkgroupStorageSize',
  'maxComputeInvocationsPerWorkgroup',
  'maxStorageBuffersPerShaderStage',
  'maxComputeWorkgroupSizeX',
  'maxComputeWorkgroupSizeY',
  'maxComputeWorkgroupSizeZ',
  'maxComputeWorkgroupsPerDimension'
]);

const scalar = (value) => typeof value === 'bigint'
  ? (value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString())
  : value;

function deviceDiagnostics(renderer) {
  const backend = renderer?.backend;
  if (backend?.isWebGPUBackend !== true) {
    return {
      compatibilityMode: null,
      timestampSupported: Boolean(backend?.disjoint),
      features: [],
      limits: {}
    };
  }

  const device = backend.device;
  const limits = {};
  for (const key of WEBGPU_LIMIT_KEYS) {
    const value = device?.limits?.[key];
    if (value != null) limits[key] = scalar(value);
  }

  return {
    compatibilityMode: backend.compatibilityMode === true,
    timestampSupported: Boolean(device?.features?.has?.('timestamp-query')),
    features: device?.features ? [...device.features].map(String).sort() : [],
    limits
  };
}

export class RendererProbe {
  constructor(renderer, {
    requestedMode = 'auto',
    reversedDepthBuffer = false,
    timingIntervalMs = 1000,
    onDeviceLost = null,
    onError = null
  } = {}) {
    if (!renderer) throw new TypeError('RendererProbe requires a renderer');
    this.renderer = renderer;
    this.info = rendererDiagnostics(renderer, requestedMode, reversedDepthBuffer);
    this.device = deviceDiagnostics(renderer);
    this.health = 'ready';
    this.lastError = null;
    this.gpuTimeMs = null;
    this.gpuSamples=[];this.lastGpuSampleAt=null;this.timingEpoch=0;this.timingError=null;
    this.frameIntervals=[];
    this.lastFrameAt=null;
    this.renderCpuMs=[];
    this.lastWorkload=null;
    this.timingIntervalMs = Math.max(250, Number(timingIntervalMs) || 1000);
    this.nextTimingAt = 0;
    this.timingPromise = null;
    this.onDeviceLost = typeof onDeviceLost === 'function' ? onDeviceLost : null;
    this.onError = typeof onError === 'function' ? onError : null;
    this.previousDeviceLost = renderer.onDeviceLost;
    this.previousError = renderer.onError;

    renderer.onDeviceLost = (detail) => {
      this.previousDeviceLost?.call(renderer, detail);
      this.health = 'lost';
      this.resetGpuSamples();
      this.lastError = normalizeRendererError(detail, 'device-lost');
      this.onDeviceLost?.(this.lastError);
    };
    renderer.onError = (detail) => {
      this.previousError?.call(renderer, detail);
      if (this.health !== 'lost') this.health = 'degraded';
      this.lastError = normalizeRendererError(detail, 'backend-error');
      this.onError?.(this.lastError);
    };
  }

  afterRender(timestamp = 0, renderCpuMs = null) {
    if(Number.isFinite(timestamp)) {
      const interval=this.lastFrameAt==null?null:timestamp-this.lastFrameAt;
      // Background-tab suspension starts a fresh window instead of inflating frame percentiles.
      if(interval>1000)this.resetMeasurements();
      else if(interval>0)pushSample(this.frameIntervals,interval);
      this.lastFrameAt=timestamp;
    }
    if(Number.isFinite(renderCpuMs) && renderCpuMs>=0)pushSample(this.renderCpuMs,renderCpuMs);
    // Three resets counters on its own animation tick. Snapshot them while
    // the submitted world frame is still current, before asynchronous readback.
    const render=this.renderer?.info?.render;
    this.lastWorkload={drawCalls:render?.drawCalls??render?.calls??null,triangles:render?.triangles??null};
    if (!this.renderer?.backend?.trackTimestamp || this.health === 'lost') return;
    if (this.timingPromise || timestamp < this.nextTimingAt) return;
    const renderer=this.renderer,epoch=this.timingEpoch;
    const pool=renderer.backend.isWebGPUBackend?renderer.backend.timestampQueryPool?.render:null;
    // Three's WebGPU pool can return the previous valid duration when no
    // queries were resolved. Its frame-array identity changes only after a
    // successful readback. Never count that stale duration as a new sample.
    if(pool&&pool.currentQueryIndex===0)return;
    const frames=pool?.frames;
    this.nextTimingAt = timestamp + this.timingIntervalMs;
    let readback;
    try{readback=renderer.resolveTimestampsAsync?.('render');}
    catch(error){readback=Promise.reject(error);}
    this.timingPromise = Promise.resolve(readback)
      .then(value=>{
        if(this.renderer!==renderer||this.timingEpoch!==epoch||this.health==='lost')return;
        if(pool&&frames===pool.frames)return;
        if(Number.isFinite(value)&&value>=0){
          this.gpuTimeMs=value;pushSample(this.gpuSamples,value);this.lastGpuSampleAt=timestamp;this.timingError=null;
        }
      })
      .catch(error=>{
        if(this.renderer===renderer&&this.timingEpoch===epoch)this.timingError=normalizeRendererError(error,'timestamp-error');
      })
      .finally(()=>{this.timingPromise=null;});
  }

  resetMeasurements(){
    this.frameIntervals.length=0;this.renderCpuMs.length=0;this.lastFrameAt=null;this.resetGpuSamples();
  }

  resetGpuSamples(){
    this.timingEpoch++;this.gpuSamples.length=0;this.gpuTimeMs=null;this.lastGpuSampleAt=null;this.nextTimingAt=0;this.timingError=null;
  }

  snapshot() {
    const age=this.lastGpuSampleAt==null?null:Math.max(0,(this.lastFrameAt??this.lastGpuSampleAt)-this.lastGpuSampleAt);
    const fresh=age!=null&&age<=this.timingIntervalMs*3&&this.health!=='lost';
    const memory=this.renderer?.info?.memory;
    const metric=value=>Number.isFinite(value)&&value>=0?value:null;
    return Object.freeze({
      ...this.info,
      health: this.health,
      gpuTiming: Boolean(this.renderer?.backend?.trackTimestamp),
      gpuTimeMs:fresh?this.gpuTimeMs:null,
      gpuRenderMs:percentiles(this.gpuSamples),
      gpuSampleAgeMs:age,
      gpuTimingState:!this.renderer?.backend?.trackTimestamp||this.health==='lost'?'unavailable':this.timingError?'error':fresh?'ready':age!=null?'stale':'pending',
      gpuTimingError:this.timingError?{...this.timingError}:null,
      trackedMemory:{scope:'renderer-accounted-not-device-vram',totalBytes:metric(memory?.total),textureBytes:metric(memory?.texturesSize),attributeBytes:metric(memory?.attributesSize),indexBytes:metric(memory?.indexAttributesSize),storageBytes:metric(memory?.storageAttributesSize),renderTargets:metric(memory?.renderTargets),uniformBytes:metric(memory?.uniformBuffersSize)},
      frameIntervalMs:percentiles(this.frameIntervals),
      renderCpuMs:percentiles(this.renderCpuMs),
      workload:{
        drawCalls:this.lastWorkload?.drawCalls??null,
        triangles:this.lastWorkload?.triangles??null,
        geometries:this.renderer?.info?.memory?.geometries ?? null,
        textures:this.renderer?.info?.memory?.textures ?? null
      },
      compatibilityMode: this.device.compatibilityMode,
      timestampSupported: this.device.timestampSupported,
      features: [...this.device.features],
      limits: { ...this.device.limits },
      lastError: this.lastError ? { ...this.lastError } : null
    });
  }

  dispose() {
    if (!this.renderer) return;
    this.resetGpuSamples();
    this.renderer.onDeviceLost = this.previousDeviceLost;
    this.renderer.onError = this.previousError;
    this.renderer = null;
  }
}

function pushSample(samples,value) {if(samples.length===240)samples.shift();samples.push(value);}
function percentiles(samples) {
  if(!samples.length)return {samples:0,p50:null,p95:null};
  const sorted=[...samples].sort((a,b)=>a-b);
  return {samples:sorted.length,p50:sorted[Math.ceil(sorted.length*.5)-1],p95:sorted[Math.ceil(sorted.length*.95)-1]};
}

function normalizeRendererError(detail, fallbackType) {
  return Object.freeze({
    type: String(detail?.type || fallbackType),
    api: detail?.api ? String(detail.api) : null,
    reason: detail?.reason ? String(detail.reason) : null,
    message: String(detail?.message || detail?.error?.message || detail || 'Unknown renderer error')
  });
}
