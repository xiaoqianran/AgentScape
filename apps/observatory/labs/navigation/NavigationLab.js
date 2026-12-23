import { ScenarioRunner } from "../../core/ScenarioRunner.js";
import { worldLabelsForNavigation } from "../../visual/WorldLabelLayer.js";
import { NavigationScenarioContext } from "./NavigationScenarioContext.js";
import { NavigationDebugRenderer } from "./visualizers/NavigationDebugRenderer.js";
import { ScenarioLab } from '../ScenarioLab.js';

export class NavigationLab extends ScenarioLab {
  constructor(options) {
    super(options, { cameraPosition: [8, 6.5, 9], controlsTarget: [0, 0.6, 0], gridSize: 32 });
    this.scene.add(this.grid);

    this.debugRenderer = new NavigationDebugRenderer(this.scene);
    this.runner = new ScenarioRunner({
      clock: this.clock,
      createContext: async () => new NavigationScenarioContext({ scene: this.scene }).init()
    });
  }

  async load(scenario) {
    this.checkpointFrame = null;
    this.clock.pause();
    // Revisions are local to each context. Two different scenarios can finish
    // with the same revision, so never reuse a previous scene's debug snapshot.
    this.lastDebugContext = null;
    this.lastDebugRevision = null;
    this.lastDebugSnapshot = null;
    await this.runner.load(scenario);
    this.fitScenario(scenario);
    this.refreshDebug({ force: true });
    this.emitTelemetry();
  }

  fitScenario(scenario) {
    let position;
    let target;
    if (scenario.id.includes("disconnected")) {
      position = [8, 6.8, 9.5];
      target = [0, 0.2, 0];
    } else if (scenario.id.includes("gap")) {
      position = [7.8, 6.2, 8.6];
      target = [0, 0.8, 0];
    } else {
      position = [7.5, 5.8, 8.5];
      target = [0, 0.2, 0];
    }
    this.cameraRig.moveTo(position, target);
  }

  setNavMeshDebug(visible) { this.debugRenderer.setNavMeshVisible(visible); }

  setPathDebug(visible) { this.debugRenderer.setPathVisible(visible); }

  setEndpointsDebug(visible) { this.debugRenderer.setEndpointsVisible(visible); }

  setObstaclesDebug(visible) { this.debugRenderer.setObstaclesVisible(visible); }

  refreshDebug({ force = false } = {}) {
    const context = this.runner.context;
    if (!context) return false;
    const revision = context.debugRevision ?? 0;
    if (!force && context === this.lastDebugContext && revision === this.lastDebugRevision) return false;
    const snapshot = context.debugSnapshot?.();
    this.lastDebugContext = context;
    this.lastDebugRevision = revision;
    this.lastDebugSnapshot = snapshot || null;
    this.worldLabels.setLabels(worldLabelsForNavigation(snapshot || null));
    this.debugRenderer.update(snapshot || null);
    return true;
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
      inspector: context.inspect(),
      assertions: this.runner.assertions(),
      metrics: {
        backend: snapshot.status?.backend?.identity || "unknown",
        state: snapshot.status?.state || "unknown",
        "nav triangles": snapshot.navMesh?.triangleCount ?? 0,
        reachable: snapshot.route?.reachable ?? "—",
        reason: snapshot.route?.reason || "—",
        waypoints: snapshot.route?.path?.length ?? 0,
        cost: snapshot.route?.cost ?? "—",
        "query time": `${context.lastStepMs.toFixed(3)} ms`
      }
    };
  }
}
