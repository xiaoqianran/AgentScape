import * as THREE from 'three';
import { SimulationClock } from '../core/SimulationClock.js';
import { FrameCadence } from '../core/FrameCadence.js';
import { createObservatoryGrid, disposeObservatoryGrid } from '../visual/ObservatoryGrid.js';
import { disposeObservatoryGround } from '../visual/ObservatoryGround.js';
import { resizeObservatoryRenderer } from '../visual/RendererQuality.js';
import { createObservatoryRenderSurface } from '../visual/ObservatoryRenderSurface.js';
import { WorldLabelLayer } from '../visual/WorldLabelLayer.js';

// A lab owns its scenario policy and diagnostics. This host owns just one
// clock, render loop, viewport and cleanup path for that scenario.
export class ScenarioLab {
  constructor({ viewport, onTelemetry, rendererMode = 'auto', rendererTiming = false, onRendererFailure = null },
      { cameraPosition, gridSize = 24, ...surfaceOptions }) {
    this.viewport = viewport;
    this.onTelemetry = onTelemetry;
    this.rendererMode = rendererMode;
    this.rendererTiming = Boolean(rendererTiming);
    this.onRendererFailure = onRendererFailure;
    this.surfaceOptions = surfaceOptions;
    this.autoAnimate = true;
    this.clock = new SimulationClock({ fixedDt: 1 / 60, maxSubSteps: 8 });
    this.cadence = new FrameCadence({ debugHz: 15, telemetryHz: 5 });
    this.checkpointFrame = null;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, 1, 0.05, 200);
    this.camera.position.set(...cameraPosition);
    this.worldLabels = new WorldLabelLayer({ scene: this.scene, camera: this.camera, viewport });
    this.grid = createObservatoryGrid({ size: gridSize });
  }

  async init() {
    Object.assign(this, await createObservatoryRenderSurface({
      viewport: this.viewport, scene: this.scene, camera: this.camera,
      rendererMode: this.rendererMode, rendererTiming: this.rendererTiming,
      onRendererFailure: this.onRendererFailure, ...this.surfaceOptions
    }));
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.viewport);
    this.resize();
    this.animation = this.autoAnimate ? requestAnimationFrame(timestamp => this.frame(timestamp)) : null;
    return this;
  }

  async load(scenario) {
    this.checkpointFrame = null;
    this.clock.pause();
    this.lastDebugSnapshot = null;
    await this.runner.load(scenario);
    this.fitScenario(scenario);
    this.refreshDebug({ force: true });
    this.emitTelemetry();
  }

  focusScenario() {
    if (this.runner.scenario) this.fitScenario(this.runner.scenario);
  }
  setWorldLabelsVisible(visible) { this.worldLabels.setVisible(visible); }
  setGridVisible(visible) { this.grid.visible = Boolean(visible); }

  toggleRunning() {
    this.clock.toggle();
    this.emitTelemetry();
    return this.clock.running;
  }

  step(count = 1) {
    this.clock.pause();
    this.runner.step(count);
    this.refreshDebug();
    this.emitTelemetry();
  }

  async reset() {
    await this.runner.reset();
    this.refreshDebug();
    this.emitTelemetry();
  }

  captureCheckpoint() {
    this.checkpointFrame = this.clock.frame;
    this.emitTelemetry();
    return this.checkpointFrame;
  }

  async restoreCheckpoint() {
    const frame = this.checkpointFrame;
    if (!Number.isInteger(frame) || frame < 0) return null;
    this.clock.pause();
    await this.runner.replayTo(frame);
    this.refreshDebug();
    this.emitTelemetry();
    return frame;
  }

  telemetrySnapshot(context) { return this.lastDebugSnapshot || context.debugSnapshot(); }

  telemetry() {
    const { scenario, context } = this.runner;
    if (!scenario || !context) return null;
    const snapshot = this.telemetrySnapshot(context);
    return {
      scenario,
      clock: this.clock,
      checkpointFrame: this.checkpointFrame,
      inspector: context.inspect(scenario.inspect),
      assertions: this.runner.assertions(),
      metrics: this.telemetryMetrics(context, snapshot)
    };
  }

  emitTelemetry() {
    const data = this.telemetry();
    if (data) this.onTelemetry?.(data);
  }

  renderFrame(timestamp = performance.now()) {
    if (!this.cameraRig.update(timestamp)) this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.rendererProbe?.afterRender(timestamp);
    this.worldLabels.render();
  }

  frame(timestamp) {
    if (this.rendererState?.failed) return;
    const stepped = this.runner.tick(timestamp);
    if (stepped && this.cadence.shouldDebug(timestamp)) this.refreshDebug();
    if ((stepped || this.rendererTiming) && this.cadence.shouldTelemetry(timestamp)) this.emitTelemetry();
    this.renderFrame(timestamp);
    if (this.autoAnimate) this.animation = requestAnimationFrame(next => this.frame(next));
  }

  resize() {
    this.renderQuality = resizeObservatoryRenderer({ renderer: this.renderer, camera: this.camera, viewport: this.viewport });
    this.worldLabels.resize();
  }

  async dispose() {
    if (this.animation != null) cancelAnimationFrame(this.animation);
    this.resizeObserver?.disconnect?.();
    await this.runner.dispose();
    this.debugRenderer.dispose();
    for (const renderer of this.extraDebugRenderers || []) renderer.dispose();
    this.worldLabels.dispose();
    this.controls?.dispose?.();
    if (this.ground) disposeObservatoryGround(this.ground);
    disposeObservatoryGrid(this.grid);
    this.renderer?.dispose?.();
    this.renderer?.domElement?.remove?.();
  }
}
