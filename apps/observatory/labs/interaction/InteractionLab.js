import { ScenarioRunner } from "../../core/ScenarioRunner.js";
import { createObservatoryGround } from "../../visual/ObservatoryGround.js";
import { worldLabelsForInteraction } from "../../visual/WorldLabelLayer.js";
import { InteractionScenarioContext } from "./InteractionScenarioContext.js";
import { InteractionDebugRenderer } from "./visualizers/InteractionDebugRenderer.js";
import { NormalizedColliderRenderer } from "../physics/visualizers/NormalizedColliderRenderer.js";
import { ScenarioLab } from '../ScenarioLab.js';

export class InteractionLab extends ScenarioLab {
  constructor(options) {
    super(options, { cameraPosition: [6, 4.8, 7.5], controlsTarget: [0, 0.9, 0] });
    this.ground = createObservatoryGround({ size: 20, accentColor: 0x8caaee });
    this.scene.add(this.ground, this.grid);

    this.debugRenderer = new InteractionDebugRenderer(this.scene);
    this.colliderRenderer = new NormalizedColliderRenderer(this.scene);
    this.extraDebugRenderers = [this.colliderRenderer];
    this.runner = new ScenarioRunner({
      clock: this.clock,
      createContext: async () => new InteractionScenarioContext({ scene: this.scene }).init()
    });
  }

  fitScenario(scenario) {
    let position;
    let target;
    if (scenario.id.includes("place")) {
      position = [5.5, 4.8, 6.8];
      target = [0, 0.9, 0];
    } else if (scenario.id.includes("los")) {
      position = [4.6, 3.5, 5.8];
      target = [0, 0.8, 0.3];
    } else {
      position = [5, 4, 6];
      target = [0, 1, 0];
    }
    this.cameraRig.moveTo(position, target);
  }

  setInteractionLosDebug(visible) { this.debugRenderer.setLosVisible(visible); }

  setInteractionSupportDebug(visible) { this.debugRenderer.setSupportVisible(visible); }

  setInteractionStateDebug(visible) { this.debugRenderer.setStateVisible(visible); }

  setNormalizedDebug(visible) { this.colliderRenderer.setVisible(visible); }

  refreshDebug() {
    const context = this.runner.context;
    if (!context) return;
    const scenario = this.runner.scenario;
    const isReach = scenario?.id?.includes("reach");
    const snapshot = context.debugSnapshot({ actorId: isReach ? "agent" : null, targetId: isReach ? "cup" : null });
    this.lastDebugSnapshot = snapshot;
    this.worldLabels.setLabels(worldLabelsForInteraction(snapshot || null));
    this.debugRenderer.update(snapshot);
    this.colliderRenderer.update(snapshot.physics || null);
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
        backend: "rapier + bvh",
        held: snapshot.held?.human || "—",
        action: snapshot.action?.name || "—",
        interactable: snapshot.reach?.interactable ?? "—",
        blocker: snapshot.reach?.lineOfSight?.hit?.id || "—",
        "support on": snapshot.support?.supported ?? "—",
        events: snapshot.events?.length ?? 0
      }
    };
  }
}
