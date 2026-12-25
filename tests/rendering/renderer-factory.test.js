import { describe, expect, it, vi } from 'vitest';
import {
  RENDERER_MODE,
  createRenderer,
  normalizeRendererMode,
  rendererBackend,
  rendererDiagnostics
} from '../../modules/rendering/createRenderer.js';
import { RendererProbe } from '../../modules/rendering/RendererProbe.js';
import { budgetGaussianData, DEFAULT_RUNTIME_SPLAT_BUDGET } from '../../modules/rendering/loadGaussianSplatVisual.js';

class FakeRenderer {
  constructor(parameters = {}) {
    this.parameters = parameters;
    this.isWebGPURenderer = true;
    this.backend = parameters.forceWebGL ? { isWebGLBackend: true } : { isWebGPUBackend: true };
    this.init = vi.fn(async () => this);
    this.dispose = vi.fn();
  }
}

class FallbackRenderer extends FakeRenderer {
  constructor(parameters = {}) {
    super(parameters);
    this.init = vi.fn(async () => {
      this.backend = { isWebGLBackend: true };
      return this;
    });
  }
}

describe('renderer factory', () => {
  it('reports bounded frame and CPU percentiles without inventing GPU measurements',()=>{
    const renderer=new FakeRenderer();
    renderer.info={render:{drawCalls:45,triangles:1200},memory:{geometries:20,textures:3}};
    const probe=new RendererProbe(renderer);
    for(let i=0;i<300;i++)probe.afterRender(i*16,2);
    expect(probe.snapshot()).toMatchObject({
      gpuTimeMs:null,frameIntervalMs:{samples:240,p50:16,p95:16},renderCpuMs:{samples:240,p50:2,p95:2},
      workload:{drawCalls:45,triangles:1200,geometries:20,textures:3}
    });
    probe.afterRender(10000,3);
    expect(probe.snapshot().frameIntervalMs.samples).toBe(0);
    probe.dispose();
  });
  it('normalizes explicit renderer modes without browser feature detection', () => {
    expect(normalizeRendererMode()).toBe(RENDERER_MODE.AUTO);
    expect(normalizeRendererMode('WEBGPU')).toBe(RENDERER_MODE.WEBGPU);
    expect(normalizeRendererMode('webgl')).toBe(RENDERER_MODE.WEBGL2);
    expect(normalizeRendererMode('webgl-legacy')).toBe(RENDERER_MODE.WEBGL_LEGACY);
    expect(() => normalizeRendererMode('canvas2d')).toThrowError(/Unsupported renderer mode/);
  });

  it('initializes WebGPURenderer before returning backend diagnostics', async () => {
    const result = await createRenderer({ RendererClass: FakeRenderer });
    expect(result.renderer.init).toHaveBeenCalledTimes(1);
    expect(result.renderer.parameters).toMatchObject({ antialias: true, alpha: false, trackTimestamp: false, forceWebGL: false, powerPreference:'high-performance' });
    expect(result.info).toEqual({
      renderer: 'WebGPURenderer',
      requestedMode: 'auto',
      backend: 'webgpu',
      fallback: false
    });
  });

  it('uses the WebGPURenderer WebGL2 backend instead of constructing WebGLRenderer', async () => {
    const result = await createRenderer({ mode: 'webgl2', RendererClass: FakeRenderer });
    expect(result.renderer.parameters.forceWebGL).toBe(true);
    expect(rendererBackend(result.renderer)).toBe('webgl2');
    expect(rendererDiagnostics(result.renderer, 'webgl2').backend).toBe('webgl2');
  });


  it('requires explicit WebGLBackend opt-in and preserves the normal mode', async () => {
    for(const mode of ['auto','webgpu','webgl-legacy']){
      await expect(createRenderer({mode,reversedDepthBuffer:true,RendererClass:FakeRenderer}))
        .rejects.toMatchObject({code:'RENDERER_REVERSED_DEPTH_MODE_INVALID'});
    }
    await expect(createRenderer({mode:'webgl2',reversedDepthBuffer:'true',RendererClass:FakeRenderer}))
      .rejects.toMatchObject({code:'RENDERER_REVERSED_DEPTH_MODE_INVALID'});
    const dispose=vi.fn();
    class Unexpected extends FakeRenderer {
      constructor(p){super(p);this.backend={isWebGPUBackend:true};this.dispose=dispose;}
    }
    await expect(createRenderer({mode:'webgl2',reversedDepthBuffer:true,RendererClass:Unexpected}))
      .rejects.toMatchObject({code:'RENDERER_REVERSED_DEPTH_BACKEND_INVALID'});
    expect(dispose).toHaveBeenCalledOnce();
    const normal=await createRenderer({mode:'webgl2',RendererClass:FakeRenderer});
    expect(normal.renderer.parameters).not.toHaveProperty('reversedDepthBuffer');
    expect(normal.info).not.toHaveProperty('depthBuffer');
  });

  it.each([true,false])('reports backend actual reverse %s, not merely the request',async actual=>{
    class Initialized extends FakeRenderer {
      constructor(parameters){
        super(parameters);
        this.init=vi.fn(async()=>{ this.reversedDepthBuffer=actual; return this; });
      }
    }
    const {renderer,info}=await createRenderer({mode:'webgl2',reversedDepthBuffer:true,RendererClass:Initialized});
    expect(renderer.parameters).toMatchObject({forceWebGL:true,reversedDepthBuffer:true});
    const depthBuffer={requested:'reversed',active:actual?'reversed':'standard',fallback:!actual};
    expect(info.depthBuffer).toEqual(depthBuffer);
    const probe=new RendererProbe(renderer,{requestedMode:'webgl2',reversedDepthBuffer:true});
    expect(probe.snapshot().depthBuffer).toEqual(depthBuffer);
    probe.dispose();
  });

  it('passes timestamp tracking through without changing the renderer backend contract', async () => {
    const result = await createRenderer({ trackTimestamp: true, RendererClass: FakeRenderer });
    expect(result.renderer.parameters.trackTimestamp).toBe(true);
    expect(result.info.backend).toBe('webgpu');
  });

  it('samples GPU time at a bounded cadence and surfaces renderer health', async () => {
    const previousDeviceLost = vi.fn();
    const previousError = vi.fn();
    const renderer = {
      isWebGPURenderer: true,
      backend: {
        isWebGPUBackend: true,
        trackTimestamp: true,
        compatibilityMode: false,
        device: {
          features: new Set(['timestamp-query', 'texture-compression-bc', 'shader-f16']),
          limits: {
            maxTextureDimension2D: 8192,
            maxBindGroups: 4,
            maxStorageBufferBindingSize: 134217728,
            maxComputeInvocationsPerWorkgroup: 256,
            maxComputeWorkgroupSizeX: 256,
            maxComputeWorkgroupSizeY: 256,
            maxComputeWorkgroupSizeZ: 64,
            maxComputeWorkgroupsPerDimension: 65535
          }
        }
      },
      onDeviceLost: previousDeviceLost,
      onError: previousError,
      resolveTimestampsAsync: vi.fn(async () => 1.25)
    };
    const onDeviceLost = vi.fn();
    const onError = vi.fn();
    const probe = new RendererProbe(renderer, { requestedMode: 'webgpu', timingIntervalMs: 1000, onDeviceLost, onError });

    probe.afterRender(1000);
    await probe.timingPromise;
    probe.afterRender(1100);
    expect(renderer.resolveTimestampsAsync).toHaveBeenCalledTimes(1);
    expect(probe.snapshot()).toMatchObject({
      backend: 'webgpu',
      health: 'ready',
      gpuTiming: true,
      gpuTimeMs: 1.25,
      timestampSupported: true,
      compatibilityMode: false,
      features: ['shader-f16', 'texture-compression-bc', 'timestamp-query'],
      limits: expect.objectContaining({
        maxStorageBufferBindingSize: 134217728,
        maxComputeInvocationsPerWorkgroup: 256,
        maxComputeWorkgroupSizeX: 256
      })
    });

    renderer.onError({ api: 'WebGPU', type: 'GPUValidationError', message: 'bad binding' });
    expect(previousError).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ type: 'GPUValidationError' }));
    expect(probe.snapshot().health).toBe('degraded');

    renderer.onDeviceLost({ api: 'WebGPU', reason: 'unknown', message: 'device reset' });
    expect(previousDeviceLost).toHaveBeenCalledOnce();
    expect(onDeviceLost).toHaveBeenCalledWith(expect.objectContaining({ type: 'device-lost' }));
    expect(probe.snapshot().health).toBe('lost');

    probe.dispose();
    expect(renderer.onDeviceLost).toBe(previousDeviceLost);
    expect(renderer.onError).toBe(previousError);
  });

  it('fails clearly when WebGPU is required but Three falls back to WebGL2', async () => {
    await expect(createRenderer({ mode: 'webgpu', RendererClass: FallbackRenderer }))
      .rejects.toMatchObject({ code: 'RENDERER_WEBGPU_REQUIRED', backend: 'webgl2' });
  });

  it('pins the invalid renderer mode fallback strategy with a stable error code', () => {
    expect(normalizeRendererMode('')).toBe(RENDERER_MODE.AUTO);
    expect(normalizeRendererMode('  Auto ')).toBe(RENDERER_MODE.AUTO);
    expect(normalizeRendererMode('WebGL')).toBe(RENDERER_MODE.WEBGL2);
    for (const invalid of ['canvas2d', 'vulkan', 'webgl3', 'AUTO-', 0, true, {}]) {
      expect(() => normalizeRendererMode(invalid)).toThrowError(
        expect.objectContaining({ code: 'RENDERER_MODE_INVALID' })
      );
    }
  });

  it('reports WebGL2 fallback diagnostics with requested, backend and fallback fields in auto mode', async () => {
    const result = await createRenderer({ mode: 'auto', RendererClass: FallbackRenderer });
    expect(result.info).toEqual({
      renderer: 'WebGPURenderer',
      requestedMode: 'auto',
      backend: 'webgl2',
      fallback: true
    });
  });

  it('reports timestamp support as unavailable without throwing when the device lacks timestamp-query', () => {
    const renderer = {
      isWebGPURenderer: true,
      backend: {
        isWebGPUBackend: true,
        device: { features: new Set(['shader-f16']), limits: { maxBindGroups: 4 } }
      },
      resolveTimestampsAsync: vi.fn(async () => 1)
    };
    const probe = new RendererProbe(renderer);
    expect(probe.snapshot()).toMatchObject({ timestampSupported: false, gpuTiming: false, gpuTimeMs: null });
    expect(() => probe.afterRender(1000)).not.toThrow();
    expect(renderer.resolveTimestampsAsync).not.toHaveBeenCalled();
    probe.dispose();
  });
});

describe('gaussian splat budget', () => {
  const splatData = (count) => ({
    position: new Float32Array(count * 4).map((_, index) => index),
    color: new Float32Array(count * 4).map((_, index) => index + 1),
    covariance: new Float32Array(count * 8).map((_, index) => index + 2),
    extra: { sh1: new Float32Array(count * 2).map((_, index) => index + 3) }
  });

  it('treats maxSplats=0 and other unusable budgets as the default runtime budget', () => {
    for (const budget of [0, Number.NaN, Number.POSITIVE_INFINITY, -5]) {
      const result = budgetGaussianData(splatData(8), budget);
      expect(result).toMatchObject({ sourceSplatCount: 8, splatCount: 8, sampled: false });
    }
    const oversized = budgetGaussianData(splatData(8), DEFAULT_RUNTIME_SPLAT_BUDGET * 2);
    expect(oversized).toMatchObject({ sourceSplatCount: 8, splatCount: 8, sampled: false });
  });

  it('samples the same splat set deterministically for identical inputs', () => {
    const first = budgetGaussianData(splatData(10), 4);
    const second = budgetGaussianData(splatData(10), 4);
    expect(first).toMatchObject({ sourceSplatCount: 10, splatCount: 4, sampled: true });
    expect([...first.data.position]).toEqual([...second.data.position]);
    expect([...first.data.color]).toEqual([...second.data.color]);
    expect([...first.data.covariance]).toEqual([...second.data.covariance]);
    expect([...first.data.extra.sh1]).toEqual([...second.data.extra.sh1]);
    expect(first.data.position.length).toBe(16);
  });
});

describe('renderer timing freshness and resource accounting',()=>{
 it('does not resample a stale WebGPU query pool result and reports tracked bytes separately',async()=>{
   const pool={currentQueryIndex:2,frames:[1]},renderer={isWebGPURenderer:true,backend:{isWebGPUBackend:true,trackTimestamp:true,timestampQueryPool:{render:pool}},info:{memory:{total:4096,texturesSize:1024,renderTargets:2}},
     resolveTimestampsAsync:vi.fn(async()=>{pool.frames=[2];return 3;})};
   const probe=new RendererProbe(renderer);
   probe.afterRender(0);await probe.timingPromise;
   expect(probe.snapshot()).toMatchObject({gpuTimingState:'ready',gpuTimeMs:3,gpuRenderMs:{samples:1,p50:3,p95:3},trackedMemory:{scope:'renderer-accounted-not-device-vram',totalBytes:4096,textureBytes:1024,renderTargets:2}});
   renderer.resolveTimestampsAsync.mockResolvedValue(3);
   for(let i=1;i<=4;i++){probe.afterRender(i*1000);await probe.timingPromise;}
   expect(probe.snapshot()).toMatchObject({gpuTimeMs:null,gpuTimingState:'stale',gpuRenderMs:{samples:1}});
   probe.dispose();
 });
 it('handles synchronous readback failure and discards late results after a background gap or disposal',async()=>{
   let release;
   const renderer={backend:{isWebGPUBackend:true,trackTimestamp:true},resolveTimestampsAsync:vi.fn(()=>{throw Error('readback failed');})};
   const probe=new RendererProbe(renderer);
   expect(()=>probe.afterRender(0)).not.toThrow();await probe.timingPromise;
   expect(probe.snapshot()).toMatchObject({gpuTimingState:'error',gpuTimeMs:null,gpuTimingError:{message:'readback failed'}});
   renderer.resolveTimestampsAsync.mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
   probe.afterRender(1000);const pending=probe.timingPromise;
   probe.afterRender(4000);release(5);await pending;
   expect(probe.snapshot()).toMatchObject({gpuTimeMs:null,gpuRenderMs:{samples:0}});
   probe.afterRender(4016);const late=probe.timingPromise;probe.dispose();release(7);await late;
   expect(probe.snapshot()).toMatchObject({gpuTimeMs:null,gpuRenderMs:{samples:0},gpuTimingState:'unavailable'});
 });
});

it('keeps the submitted draw workload when the renderer asynchronously resets its counters',()=>{
 const renderer=new FakeRenderer();renderer.info={render:{drawCalls:42,triangles:1200},memory:{geometries:9}};
 const probe=new RendererProbe(renderer);probe.afterRender(16,1);
 renderer.info.render.drawCalls=0;renderer.info.render.triangles=0;
 expect(probe.snapshot().workload).toMatchObject({drawCalls:42,triangles:1200,geometries:9});
 probe.afterRender(32,1);expect(probe.snapshot().workload.drawCalls).toBe(0);probe.dispose();
});

it('releases a partially initialized renderer before propagating the original init failure',async()=>{
  const error=new Error('INIT_FAILED'),release=vi.fn(async()=>{throw Error('DISPOSE_FAILED');});
  class BrokenRenderer extends FakeRenderer {
    constructor(options){super(options);this.init=vi.fn(async()=>{throw error;});this.dispose=release;}
  }
  const report=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try {
    await expect(createRenderer({RendererClass:BrokenRenderer})).rejects.toBe(error);
    expect(release).toHaveBeenCalledOnce();
  } finally {report.mockRestore();}
});
