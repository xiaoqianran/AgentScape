import * as THREE from "three";
import { ScenarioRunner } from "../../core/ScenarioRunner.js";
import { worldLabelsForPhysics } from "../../visual/WorldLabelLayer.js";
import { PhysicsScenarioContext } from "./PhysicsScenarioContext.js";
import { compareManifestToPhysics } from "./ManifestColliderSnapshot.js";
import { PhysicsDebugRenderer } from "./visualizers/PhysicsDebugRenderer.js";
import { NormalizedColliderRenderer } from "./visualizers/NormalizedColliderRenderer.js";
import { ManifestColliderRenderer } from "./visualizers/ManifestColliderRenderer.js";
import { ColliderDifferenceRenderer } from "./visualizers/ColliderDifferenceRenderer.js";
import { PhysicsVectorRenderer } from "./visualizers/PhysicsVectorRenderer.js";
import { createPhysicsBackend } from "./backends.js";
import { ScenarioLab } from '../ScenarioLab.js';

export class PhysicsLab extends ScenarioLab {
  constructor(options) {
    super(options, { cameraPosition: [7.5, 5.5, 8.5], controlsTarget: [0, 1.4, 0], shadowType: THREE.PCFShadowMap });
    const { backendId = 'rapier', autoAnimate = true, characterControllerOptions = null } = options;
    this.backendId = backendId;
    this.autoAnimate = autoAnimate;
    this.characterControllerOptions = characterControllerOptions;
    this.scene.add(this.grid);

    this.debugRenderer = new PhysicsDebugRenderer(this.scene);
    this.normalizedColliderRenderer = new NormalizedColliderRenderer(this.scene);
    this.manifestColliderRenderer = new ManifestColliderRenderer(this.scene);
    this.colliderDifferenceRenderer = new ColliderDifferenceRenderer(this.scene);
    this.vectorRenderer = new PhysicsVectorRenderer(this.scene);
    this.nativeDebugVisible = true;
    this.normalizedDebugVisible = true;
    this.manifestDebugVisible = true;
    this.differenceDebugVisible = true;
    this.velocityDebugVisible = true;
    this.jointDebugVisible = true;
    this.contactDebugVisible = true;
    this.extraDebugRenderers = [this.normalizedColliderRenderer, this.manifestColliderRenderer, this.colliderDifferenceRenderer, this.vectorRenderer];
    this.runner = new ScenarioRunner({
      clock: this.clock,
      createContext: async () => {
        const backend = await createPhysicsBackend(this.backendId);
        return new PhysicsScenarioContext({ scene: this.scene, backend, characterControllerOptions: this.characterControllerOptions }).init();
      }
    });
  }

  fitScenario(scenario) {
    let position;
    let target;
    if (scenario.id.includes("hinge")) {
      position = [5.8, 3.8, 6.8];
      target = [0, 1.1, 0];
    } else if (scenario.id.includes("stack")) {
      position = [7, 5.5, 8];
      target = [0, 2.2, 0];
    } else {
      position = [7, 4.8, 8];
      target = [0, 1.8, 0];
    }
    this.cameraRig.moveTo(position, target);
  }

  step(count = 1) {
    this.clock.pause();
    this.runner.step(count);
    this.emitTelemetry();
  }

  setNativeDebug(visible) {
    this.nativeDebugVisible = visible;
    this.debugRenderer.setVisible(visible);
    this.refreshDebug();
  }

  setDifferenceDebug(visible) {
    this.differenceDebugVisible = Boolean(visible);
    this.colliderDifferenceRenderer.setVisible(visible);
    this.refreshDebug();
  }

  setManifestDebug(visible) {
    this.manifestDebugVisible = Boolean(visible);
    this.manifestColliderRenderer.setVisible(visible);
    this.refreshDebug();
  }

  setNormalizedDebug(visible) {
    this.normalizedDebugVisible = Boolean(visible);
    this.normalizedColliderRenderer.setVisible(visible);
    this.refreshDebug();
  }

  setVelocityDebug(visible) {
    this.velocityDebugVisible = Boolean(visible);
    this.vectorRenderer.setVelocityVisible(visible);
    this.refreshDebug();
  }

  setJointDebug(visible) {
    this.jointDebugVisible = Boolean(visible);
    this.vectorRenderer.setJointVisible(visible);
    this.refreshDebug();
  }

  setContactDebug(visible) {
    this.contactDebugVisible = Boolean(visible);
    this.vectorRenderer.setContactVisible(visible);
    this.refreshDebug();
  }

  refreshDebug() {
    const context = this.runner.context;
    const snapshot = context?.debugSnapshot({ nativeGeometry:this.nativeDebugVisible, contacts:this.contactDebugVisible });
    const manifestSnapshot = context?.manifestSnapshot?.() || null;
    this.lastDebugSnapshot = snapshot || null;
    this.worldLabels.setLabels(worldLabelsForPhysics(snapshot || null));
    this.lastManifestSnapshot = manifestSnapshot;
    this.lastTruthComparison = snapshot && manifestSnapshot ? compareManifestToPhysics(manifestSnapshot, snapshot) : null;
    if (this.nativeDebugVisible) this.debugRenderer.update(snapshot?.nativeGeometry || null);
    if (this.normalizedDebugVisible) this.normalizedColliderRenderer.update(snapshot || null);
    if (this.manifestDebugVisible) this.manifestColliderRenderer.update(manifestSnapshot);
    if (this.differenceDebugVisible) this.colliderDifferenceRenderer.update(this.lastTruthComparison);
    this.vectorRenderer.update(snapshot || null);
  }

  telemetry() {
    const scenario = this.runner.scenario;
    const context = this.runner.context;
    if (!scenario || !context) return null;
    const profile = context.profile();
    return {
      scenario,
      clock: this.clock,
      checkpointFrame: this.checkpointFrame,
      inspector: context.inspect(scenario.inspect),
      assertions: this.runner.assertions(),
      metrics: {
        "physics.step": `${context.lastStepMs.toFixed(3)} ms`,
        backend: profile.identity,
        solver: profile.solverEnabled ? "enabled" : "disabled",
        "native debug": this.lastDebugSnapshot?.nativeGeometryAvailable ? "available" : "unavailable",
        bodies: this.lastDebugSnapshot?.metrics?.bodyCount ?? 0,
        colliders: this.lastDebugSnapshot?.metrics?.colliderCount ?? 0,
        joints: this.lastDebugSnapshot?.metrics?.jointCount ?? 0,
        contacts: this.lastDebugSnapshot?.metrics?.contactPairCount ?? 0,
        "manifest colliders": this.lastManifestSnapshot?.colliders?.length ?? 0,
        "manifest→physics pos Δ": this.lastTruthComparison?.summary?.maxPositionDelta?.toExponential?.(2) ?? "—",
        "manifest→physics rot Δ": this.lastTruthComparison?.summary?.maxRotationDelta?.toExponential?.(2) ?? "—",
        "manifest→physics shape Δ": this.lastTruthComparison?.summary?.maxShapeDelta?.toExponential?.(2) ?? "—",
        "manifest missing": this.lastTruthComparison?.summary?.missingCount ?? 0,
        "manifest shape mismatch": this.lastTruthComparison?.summary?.shapeMismatchCount ?? 0,
        entities: context.entities.size,
        "fixed dt": `${(this.clock.fixedDt * 1000).toFixed(3)} ms`
      }
    };
  }
}
