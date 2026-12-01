// Experimental labs can opt into a pixel budget; worlds use native resolution.
export const LAB_PIXEL_BUDGET = 1920 * 1080;

export function nativePixelRatio() {
  const ratio = globalThis.devicePixelRatio;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

export function viewportPixelRatio(width, height, pixelBudget = Infinity) {
  return Math.min(nativePixelRatio(), Math.sqrt(pixelBudget / (width * height)));
}

/** Read actual attachment/viewport limits, not a guessed display resolution. */
export function drawingBufferLimits(renderer) {
  const gpuLimit = renderer?.backend?.device?.limits?.maxTextureDimension2D;
  if (Number.isFinite(gpuLimit) && gpuLimit > 0) return { width:gpuLimit, height:gpuLimit };
  const gl = renderer?.backend?.gl ?? renderer?.getContext?.();
  const valid = value => Number.isFinite(value) && value > 0 ? value : Infinity;
  const attachmentLimit = Math.min(valid(renderer?.capabilities?.maxTextureSize),
    valid(gl?.getParameter?.(gl.MAX_TEXTURE_SIZE)), valid(gl?.getParameter?.(gl.MAX_RENDERBUFFER_SIZE)));
  const viewport = gl?.getParameter?.(gl.MAX_VIEWPORT_DIMS);
  return { width:Math.min(attachmentLimit,valid(viewport?.[0])),
    height:Math.min(attachmentLimit,valid(viewport?.[1])) };
}

export function worldPixelRatio(width, height, scale, limits) {
  return Math.min(nativePixelRatio()*scale, limits.width/width, limits.height/height);
}

/** Avoid two drawing-buffer allocations when both size and DPR change. */
export function resizeDrawingBuffer(renderer, width, height, ratio) {
  if (typeof renderer.setDrawingBufferSize === 'function') {
    renderer.setDrawingBufferSize(width,height,ratio);
  } else {
    renderer.setPixelRatio(ratio);
    renderer.setSize(width,height,false);
  }
}
