import { disposeBoundsTrees } from "../../../modules/rendering/spatial/ThreeBvhRuntime.js";
import { disposeVisualObject } from "../visual/DebugVisualPrimitives.js";

// Each scenario owns these visuals, so release the BVH once per subtree.
export function disposeScenarioVisuals(scene, visuals, { bvh = false } = {}) {
  for (const object of visuals) {
    scene.remove(object);
    if (bvh) disposeBoundsTrees(object);
    disposeVisualObject(object);
  }
}
