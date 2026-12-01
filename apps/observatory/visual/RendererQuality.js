import { LAB_PIXEL_BUDGET, viewportPixelRatio } from '../../../modules/rendering/viewportPixelRatio.js';

export function resizeObservatoryRenderer({ renderer, camera, viewport, pixelBudget = LAB_PIXEL_BUDGET }) {
  const width = Math.max(viewport.clientWidth, 1);
  const height = Math.max(viewport.clientHeight, 1);
  const pixelRatio = viewportPixelRatio(width, height, pixelBudget);

  if (renderer.getPixelRatio() !== pixelRatio) renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  return { width, height, pixelRatio };
}
