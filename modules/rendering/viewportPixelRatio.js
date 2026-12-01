export function viewportPixelRatio(width, height, pixelBudget = 1920 * 1080) {
  return Math.min(globalThis.devicePixelRatio || 1, 2, Math.sqrt(pixelBudget / (width * height)));
}
