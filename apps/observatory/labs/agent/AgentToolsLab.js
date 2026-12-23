import { ScenarioRunner } from "../../core/ScenarioRunner.js";
import { worldLabelsForAgent } from "../../visual/WorldLabelLayer.js";
import { AgentToolsScenarioContext } from "./AgentToolsScenarioContext.js";
import { AgentToolsDebugRenderer } from "./visualizers/AgentToolsDebugRenderer.js";
import { NormalizedColliderRenderer } from "../physics/visualizers/NormalizedColliderRenderer.js";
import { ScenarioLab } from '../ScenarioLab.js';

export class AgentToolsLab extends ScenarioLab {
  constructor(options) {
    super(options, { cameraPosition: [6, 4.6, 7], controlsTarget: [0, 0.8, 0] });
    const { contextFactory = null, contextOptions = {} } = options;
    this.contextFactory = contextFactory || (options => new AgentToolsScenarioContext(options));
    this.contextOptions = { ...contextOptions };
    this.scene.add(this.grid);

    this.debugRenderer = new AgentToolsDebugRenderer(this.scene);
    this.colliderRenderer = new NormalizedColliderRenderer(this.scene);
    this.extraDebugRenderers = [this.colliderRenderer];
    this.runner = new ScenarioRunner({
      clock: this.clock,
      createContext: async () => this.contextFactory({ scene: this.scene, ...this.contextOptions }).init()
    });
  }

  fitScenario(scenario) {
    let position;
    let target;
    if (scenario.id.includes("raycast")) {
      position = [4.5, 3.6, 7.5];
      target = [0, 0.5, 0];
    } else if (scenario.id.includes("free-space")) {
      position = [5.8, 4.8, 6.8];
      target = [0, 0.8, 0];
    } else {
      position = [5.5, 4.5, 6.5];
      target = [0, 0.7, 0];
    }
    this.cameraRig.moveTo(position, target);
  }

  setAgentToolDebug(visible) { this.debugRenderer.setVisible(visible); }

  setNormalizedDebug(visible) { this.colliderRenderer.setVisible(visible); }

  toolDefinitions() {
    return this.runner.context?.tools?.definitions?.() || [];
  }

  suggestedToolName() {
    return this.lastDebugSnapshot?.lastTool?.name || null;
  }

  async invokeTool(name, args = {}) {
    const context = this.runner.context;
    if (!context) throw new Error("工具运行时尚未准备完成");
    const started = performance.now();
    const result = await context.callAndDriveSettle(name, args);
    const policy = context.tools.executionPolicy(name, result);
    this.refreshDebug();
    this.emitTelemetry();
    return { result, policy, elapsedMs: performance.now() - started };
  }

  refreshDebug() {
    const snapshot = this.runner.context?.debugSnapshot?.();
    this.lastDebugSnapshot = snapshot || null;
    this.worldLabels.setLabels(worldLabelsForAgent(snapshot || null));
    this.debugRenderer.update(snapshot || null);
    this.colliderRenderer.update(snapshot?.physics || null);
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
        backend: snapshot.agent ? "ToolCallingAgent + AgentTools" : "AgentTools + domain skills",
        definitions: snapshot.definitions?.length ?? 0,
        tool: snapshot.lastTool?.name || "—",
        outcome: snapshot.lastTool?.policy?.outcome?.state || "—",
        verified: snapshot.lastTool?.policy?.outcome?.verified ?? "—",
        "tool.called": snapshot.toolCalls?.length ?? 0,
        "elapsed": snapshot.lastTool?.elapsedMs ? `${snapshot.lastTool.elapsedMs.toFixed(3)} ms` : "—",
        ...(snapshot.agent ? {
          "task status": snapshot.agent.taskStatus,
          "planning steps": snapshot.agent.steps,
          "gateway rounds": snapshot.gateway?.requests?.length ?? 0,
          "sequence events": snapshot.sequences?.length ?? 0
        } : {})
      }
    };
  }
}
