// Keep managed worlds sharp up to a UHD-sized drawing buffer.
export const WORLD_PIXEL_BUDGET = 3840 * 2160;
export const LAB_PIXEL_BUDGET = 1920 * 1080;

export function nativePixelRatio() {
  const ratio = globalThis.devicePixelRatio;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

export function viewportPixelRatio(width, height, pixelBudget = WORLD_PIXEL_BUDGET) {
  return Math.min(nativePixelRatio(), Math.sqrt(pixelBudget / (width * height)));
}
