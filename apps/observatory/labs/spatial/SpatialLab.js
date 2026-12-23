import { ScenarioRunner } from "../../core/ScenarioRunner.js";
import { worldLabelsForSpatial } from "../../visual/WorldLabelLayer.js";
import { SpatialScenarioContext } from "./SpatialScenarioContext.js";
import { SpatialDebugRenderer } from "./visualizers/SpatialDebugRenderer.js";
import { ScenarioLab } from '../ScenarioLab.js';

export class SpatialLab extends ScenarioLab {
  constructor(options) {
    super(options, { cameraPosition: [7, 5.5, 8], controlsTarget: [0, 1.2, 0] });
    this.scene.add(this.grid);

    this.debugRenderer = new SpatialDebugRenderer(this.scene);
    this.runner = new ScenarioRunner({
      clock: this.clock,
      createContext: async () => new SpatialScenarioContext({ scene: this.scene }).init()
    });
  }

  fitScenario(scenario) {
    let position;
    let target;
    if (scenario.id.includes("raycast")) {
      position = [4.5, 4.2, 8.5];
      target = [0.5, 0.7, 0];
    } else if (scenario.id.includes("support")) {
      position = [5.5, 4.5, 6.5];
      target = [0, 1.1, 0];
    } else {
      position = [5.5, 4, 6.5];
      target = [0.8, 0.7, 0];
    }
    this.cameraRig.moveTo(position, target);
  }

  setBoundsDebug(visible) { this.debugRenderer.setBoundsVisible(visible); }

  setRayDebug(visible) { this.debugRenderer.setRayVisible(visible); }

  setSpatialQueryDebug(visible) { this.debugRenderer.setQueryVisible(visible); }

  refreshDebug() {
    const snapshot = this.runner.context?.debugSnapshot?.();
    this.lastDebugSnapshot = snapshot || null;
    this.worldLabels.setLabels(worldLabelsForSpatial(snapshot || null));
    this.debugRenderer.update(snapshot || null);
  }

  telemetry() {
    const scenario = this.runner.scenario;
    const context = this.runner.context;
    if (!scenario || !context) return null;
    const snapshot = this.lastDebugSnapshot || context.debugSnapshot();
    return {
      scenario,
      clock: this.clock,
      checkpointFrame: this.checkpointFrame,
      inspector: context.inspect(scenario.inspect),
      assertions: this.runner.assertions(),
      metrics: {
        backend: snapshot.bvh?.raycast || "unknown",
        objects: snapshot.metrics?.objectCount ?? 0,
        overlaps: snapshot.metrics?.overlapPairCount ?? 0,
        "ray hits": snapshot.ray?.hits?.length ?? 0,
        "free space": snapshot.freeSpace?.point ? snapshot.freeSpace.point.map((value) => Number(value.toFixed(3))).join(", ") : "—",
        "fixed dt": `${(this.clock.fixedDt * 1000).toFixed(3)} ms`
      }
    };
  }
}
