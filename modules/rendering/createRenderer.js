import { WebGPURenderer } from 'three/webgpu';
import { WebGLRenderer } from 'three';

export const RENDERER_MODE = Object.freeze({
  AUTO: 'auto',
  WEBGPU: 'webgpu',
  WEBGL2: 'webgl2',
  WEBGL_LEGACY: 'webgl-legacy'
});

const VALID_MODES = new Set(Object.values(RENDERER_MODE));

export function normalizeRendererMode(value = RENDERER_MODE.AUTO) {
  const text = String(value ?? '').trim().toLowerCase();
  const mode = text === '' ? RENDERER_MODE.AUTO : (text === 'webgl' ? RENDERER_MODE.WEBGL2 : text);
  if (!VALID_MODES.has(mode)) {
    const error = new RangeError(`Unsupported renderer mode: ${value}`);
    error.code = 'RENDERER_MODE_INVALID';
    throw error;
  }
  return mode;
}

export function rendererBackend(renderer) {
  if (renderer?.backend?.isWebGPUBackend === true) return RENDERER_MODE.WEBGPU;
  if (renderer?.backend?.isWebGLBackend === true || renderer?.isWebGLRenderer === true) return RENDERER_MODE.WEBGL2;
  return 'unknown';
}

export function rendererDiagnostics(renderer, requestedMode = RENDERER_MODE.AUTO, reversedDepthBuffer = false) {
  const mode = normalizeRendererMode(requestedMode);
  const backend = rendererBackend(renderer);
  // The initialized WebGLBackend clears this public flag when EXT_clip_control is absent.
  // Do not infer active reversed depth from the constructor request or backend name.
  const reversed = mode === RENDERER_MODE.WEBGL2 && renderer?.backend?.isWebGLBackend === true && renderer.reversedDepthBuffer === true;
  return Object.freeze({
    ...(reversedDepthBuffer === true ? {depthBuffer:Object.freeze({requested:'reversed',active:reversed?'reversed':'standard',fallback:!reversed})} : {}),
    renderer: renderer?.isWebGPURenderer === true ? 'WebGPURenderer' : renderer?.constructor?.name || 'unknown',
    requestedMode: mode,
    backend,
    fallback: mode === RENDERER_MODE.AUTO && backend === RENDERER_MODE.WEBGL2
  });
}

export async function disposeOwnedRenderer(renderer) {
  if (!renderer) return;
  const context = renderer.backend?.isWebGLBackend ? renderer.backend.gl : null;
  try { await renderer.dispose?.(); }
  finally { context?.getExtension?.('WEBGL_lose_context')?.loseContext(); }
}

export async function createRenderer({
  mode = RENDERER_MODE.AUTO,
  antialias = true,
  alpha = false,
  trackTimestamp = false,
  reversedDepthBuffer = false,
  powerPreference = 'high-performance',
  RendererClass = WebGPURenderer,
  canvas = undefined
} = {}) {
  const requestedMode = normalizeRendererMode(mode);
  if (typeof reversedDepthBuffer !== 'boolean' || (reversedDepthBuffer && requestedMode !== RENDERER_MODE.WEBGL2)) {
    const error = new RangeError('Reversed depth requires explicit webgl2 (WebGPURenderer WebGLBackend) mode');
    error.code = 'RENDERER_REVERSED_DEPTH_MODE_INVALID';
    throw error;
  }
  const Renderer = requestedMode === RENDERER_MODE.WEBGL_LEGACY ? WebGLRenderer : RendererClass;
  const renderer = new Renderer({
    ...(canvas ? {canvas} : {}),
    antialias: Boolean(antialias),
    alpha: Boolean(alpha),
    trackTimestamp: Boolean(trackTimestamp),
    ...(reversedDepthBuffer ? {reversedDepthBuffer:true} : {}),
    powerPreference,
    forceWebGL: requestedMode === RENDERER_MODE.WEBGL2
  });

  try {
    await renderer.init?.();
    const info = rendererDiagnostics(renderer, requestedMode, reversedDepthBuffer);
    if (info.backend === 'unknown') {
      const error = new Error('Renderer initialized without a recognized WebGPU/WebGL2 backend');
      error.code = 'RENDERER_BACKEND_UNKNOWN';
      throw error;
    }
    if (reversedDepthBuffer && (info.backend !== RENDERER_MODE.WEBGL2 || renderer.backend?.isWebGLBackend !== true)) {
      const error = new Error('Reversed depth requires the initialized WebGPURenderer WebGLBackend');
      error.code = 'RENDERER_REVERSED_DEPTH_BACKEND_INVALID';
      throw error;
    }
    if (requestedMode === RENDERER_MODE.WEBGPU && info.backend !== RENDERER_MODE.WEBGPU) {
      const error = new Error('WebGPU renderer mode was required but Three.js fell back to WebGL2');
      error.code = 'RENDERER_WEBGPU_REQUIRED';
      error.backend = info.backend;
      throw error;
    }
    return { renderer, info };
  } catch (error) {
    try { await disposeOwnedRenderer(renderer); }
    catch (cleanupError) { console.warn('Renderer initialization cleanup failed', cleanupError); }
    throw error;
  }
}