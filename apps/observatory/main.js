import "../shared/design/tokens.css";
import "./style.css";
import { LabRegistry } from "./core/LabRegistry.js";
import { WORKSPACES, resolveWorkspace } from "./core/WorkspaceRegistry.js";
import { ObservatoryShell } from "./ui/ObservatoryShell.js";
import { createAssetModule } from "../../modules/asset/AssetModule.js";
import { rendererForLab } from './app/TelemetryAdapter.js';
import { LabActivationController } from './app/LabActivationController.js';
import { toggleSceneProbe } from './app/LabLifecycle.js';
import { ScenarioController } from './app/ScenarioController.js';
import { ServiceHealthMonitor } from './app/ServiceHealthMonitor.js';


const LABS = [
  {id:"rendering",title:"渲染诊断",load:()=>import("./labs/rendering/index.js")},
  {
    id: "assets",
    title: "资产目录",
    load: () => import("./labs/resources/assets.js")
  },
  {
    id: "gaussian",
    title: "高斯泼溅",
    load: () => import("./labs/resources/gaussian.js")
  },
  {
    id: "physics-studio",
    title: "物理工作台",
    load: () => import("./labs/physics-studio/index.js")
  },
  // Legacy labs are still live navigation entries: WorkspaceRegistry lists them
  // as workspace tools and `agent` uses `generation` as its defaultLab. Keep them
  // registered until those workspaces are migrated; the flag is metadata only.
  { id: "physics", title: "物理", legacy: true, load: () => import("./labs/physics/index.js") },
  { id: "spatial", title: "空间", legacy: true, load: () => import("./labs/spatial/index.js") },
  { id: "navigation", title: "导航", legacy: true, load: () => import("./labs/navigation/index.js") },
  { id: "interaction", title: "交互", legacy: true, load: () => import("./labs/interaction/index.js") },
  { id: "generation", title: "生成与智能体构建", legacy: true, load: () => import("./labs/generation/index.js") },
  { id: "agent", title: "智能体工具", legacy: true, load: () => import("./labs/agent/index.js") },
  { id: "agent-trace", title: "智能体轨迹", legacy: true, load: () => import("./labs/agent/traceIndex.js") }
];

class ObservatoryApp {
  constructor(root) {
    this.labs = new LabRegistry(LABS);
    this.activationController = new LabActivationController(this);
    this.scenarioController = new ScenarioController(this);
    this.assetModule = createAssetModule();
    this.shell = new ObservatoryShell(root);
    this.lab = null;
    this.labDefinition = null;
    this.scenarios = null;
    this.activeLabId = null;
    this.activeWorkspaceId = null;
    this.activeBackendId = null;
    this.activeScenarioId = null;
    this.rendererMode = "auto";
    this.rendererTiming = false;
    this.residentCullingProbe = null;
    this.indirectDrawProbe = null;
    this.compactionProbe = null;
    this.activationVersion = 0;
    this.scenarioSelectionVersion = 0;
    this.scenarioLoadPromise = Promise.resolve();

    this.serviceHealth = new ServiceHealthMonitor({ onChange: (services) => this.shell.serviceHealth.render(services) });
    this.shell.serviceHealth.onRefresh(() => this.serviceHealth.refresh());
    this.serviceHealth.start();

    this.shell.configureWorkspaces(WORKSPACES);
    this.shell.configureLabs(this.labs.list(), null);
    this.shell.onWorkspaceChange = (workspaceId) => {
      this.changeWorkspace(workspaceId).catch((error) => this.reportActivationError(error));
    };
    this.shell.bind({
      onRun: () => this.lab?.toggleRunning?.(),
      onStep: () => this.lab?.step?.(1),
      onStep10: () => this.lab?.step?.(10),
      onReset: () => this.lab?.reset?.(),
      onCheckpoint: () => this.lab?.captureCheckpoint?.(),
      onRestore: () => this.lab?.restoreCheckpoint?.(),
      onNativeDebug: (visible) => this.lab?.setNativeDebug?.(visible),
      onManifestDebug: (visible) => this.lab?.setManifestDebug?.(visible),
      onDifferenceDebug: (visible) => this.lab?.setDifferenceDebug?.(visible),
      onNormalizedDebug: (visible) => this.lab?.setNormalizedDebug?.(visible),
      onVelocityDebug: (visible) => this.lab?.setVelocityDebug?.(visible),
      onJointDebug: (visible) => this.lab?.setJointDebug?.(visible),
      onContactDebug: (visible) => this.lab?.setContactDebug?.(visible),
      onBoundsDebug: (visible) => this.lab?.setBoundsDebug?.(visible),
      onRayDebug: (visible) => this.lab?.setRayDebug?.(visible),
      onSpatialQueryDebug: (visible) => this.lab?.setSpatialQueryDebug?.(visible),
      onNavMeshDebug: (visible) => this.lab?.setNavMeshDebug?.(visible),
      onPathDebug: (visible) => this.lab?.setPathDebug?.(visible),
      onEndpointsDebug: (visible) => this.lab?.setEndpointsDebug?.(visible),
      onObstaclesDebug: (visible) => this.lab?.setObstaclesDebug?.(visible),
      onInteractionLosDebug: (visible) => this.lab?.setInteractionLosDebug?.(visible),
      onInteractionSupportDebug: (visible) => this.lab?.setInteractionSupportDebug?.(visible),
      onInteractionStateDebug: (visible) => this.lab?.setInteractionStateDebug?.(visible),
      onAgentToolDebug: (visible) => this.lab?.setAgentToolDebug?.(visible),
      onLabelsDebug: (visible) => this.lab?.setWorldLabelsVisible?.(visible),
      onGridDebug: (visible) => this.lab?.setGridVisible?.(visible),
      onFocusView: () => this.lab?.focusScenario?.(),
      onResidentCullingProbe: () => this.toggleResidentCullingProbe(),
      onIndirectDrawProbe: () => this.toggleIndirectDrawProbe(),
      onCompactionProbe: () => this.toggleCompactionProbe(),
      onComputeProbe: () => this.runComputeProbe(),
      onSpatialProbe: () => this.runSpatialProbe(),
      onLabChange: (labId) => { this.activateLab(labId).catch((error) => this.reportActivationError(error)); },
      onBackendChange: (backendId) => {
        this.activateLab(this.activeLabId, { backendId, scenarioId: this.activeScenarioId })
          .catch((error) => this.reportActivationError(error));
      }
    });
  }

  async init() {
    const params = new URLSearchParams(location.search);
    const requestedLab = params.get("lab");
    this.rendererMode = params.get("renderer") || "auto";
    this.rendererTiming = params.get("gpuTiming") === "1";
    const labId = this.labs.has(requestedLab) ? requestedLab : "physics-studio";
    this.activeWorkspaceId = resolveWorkspace(params.get("workspace"), labId).id;
    await this.activateLab(labId, {
      backendId: params.get("backend"),
      scenarioId: params.get("scenario")
    });
  }

  async activateLab(labId, options = {}) {
    return this.activationController.activateLab(labId, options);
  }

  async changeWorkspace(workspaceId) {
    const workspace = WORKSPACES.find(item => item.id === workspaceId);
    if (!workspace) return;
    this.activeWorkspaceId = workspaceId;
    if (this.activeLabId === workspace.defaultLab) {
      this.shell.configureWorkspace(workspace, this.activeLabId);
      if (workspace.id === "rendering") this.shell.setRightTab("inspect");
      this.updateUrl();
    } else await this.activateLab(workspace.defaultLab);
  }

  reportActivationError(error) {
    console.error('[Observatory] Lab 激活失败', error);
    this.shell.setActivationError(error?.message || String(error));
  }

  async runComputeProbe() {
    const renderer = rendererForLab(this.lab);
    this.shell.setComputeProbeRunning(true);
    try {
      const {runWebGPUComputeProbe}=await import('./probes/rendering/WebGPUComputeProbe.js');
      const result = await runWebGPUComputeProbe(renderer);
      this.shell.renderComputeProbe(result);
      return result;
    } catch (error) {
      this.shell.renderComputeProbe({ supported: true, passed: false, error: error?.message || String(error) });
      return null;
    } finally {
      this.shell.setComputeProbeRunning(false);
    }
  }

  async runSpatialProbe() {
    const renderer = rendererForLab(this.lab);
    this.shell.setSpatialProbeRunning(true);
    try {
      const {runWebGPUSpatialProbe}=await import('./probes/rendering/WebGPUSpatialProbe.js');
      const result = await runWebGPUSpatialProbe(renderer);
      this.shell.renderSpatialProbe(result);
      return result;
    } catch (error) {
      this.shell.renderSpatialProbe({ supported: true, passed: false, error: error?.message || String(error) });
      return null;
    } finally {
      this.shell.setSpatialProbeRunning(false);
    }
  }




  toggleCompactionProbe() {
    return toggleSceneProbe(this, 'compactionProbe', async renderer => {
      const { createWebGPUCompactionProbe } = await import('./probes/rendering/WebGPUCompactionProbe.js');
      return createWebGPUCompactionProbe(renderer, { count: 4096, radius: 18 });
    });
  }

  toggleIndirectDrawProbe() {
    return toggleSceneProbe(this, 'indirectDrawProbe', async renderer => {
      const { createWebGPUIndirectDrawProbe } = await import('./probes/rendering/WebGPUIndirectDrawProbe.js');
      return createWebGPUIndirectDrawProbe(renderer, { capacity: 4096, visibleCount: 256 });
    }, result => result.mesh.position.set(0, 0, 0));
  }

  toggleResidentCullingProbe() {
    return toggleSceneProbe(this, 'residentCullingProbe', async renderer => {
      const { createGPUResidentCullingProbe } = await import('./probes/rendering/WebGPUResidentCullingProbe.js');
      return createGPUResidentCullingProbe(renderer, { count: 4096, radius: 18 });
    });
  }

  selectScenario(id) { return this.scenarioController.selectScenario(id); }

  invokeTool(name, args) { return this.scenarioController.invokeTool(name, args); }

  updateUrl() {
    const url = new URL(location.href);
    url.searchParams.set("lab", this.activeLabId);
    url.searchParams.set("workspace", this.activeWorkspaceId);
    if (this.activeBackendId) url.searchParams.set("backend", this.activeBackendId);
    else url.searchParams.delete("backend");
    if (this.activeScenarioId) url.searchParams.set("scenario", this.activeScenarioId);
    history.replaceState(null, "", url);
  }
}

const root = document.querySelector("#observatory");
const app = new ObservatoryApp(root);
app.init().catch((error) => {
  console.error(error);
  app.serviceHealth.stop();
  root.textContent = `Observatory 启动失败\n\n${String(error?.message || error)}`;
  root.className = "obs-fatal";
});
