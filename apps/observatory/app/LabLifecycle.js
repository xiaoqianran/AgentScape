// The application owns the active lab; these helpers keep teardown and debug
// wiring separate from routing and presentation without owning Runtime truth.
const PROBE_UI = {
  residentCullingProbe: 'ResidentCulling', indirectDrawProbe: 'IndirectDraw', compactionProbe: 'Compaction'
};
const pendingByApp = new WeakMap();
const pendingProbes = (app) => {
  if (!pendingByApp.has(app)) pendingByApp.set(app, new Map());
  return pendingByApp.get(app);
};

function removeProbe(app, key) {
  const probe = app[key];
  if (!probe) return false;
  app[key] = null;
  probe.scene?.remove(probe.result.mesh);
  probe.result.dispose?.();
  app.shell['set' + PROBE_UI[key] + 'Result'](null);
  return true;
}

export function disposeLabProbes(app) {
  const pending = pendingProbes(app);
  for (const key of Object.keys(PROBE_UI)) {
    if (pending.delete(key)) app.shell['set' + PROBE_UI[key] + 'Busy'](false);
    removeProbe(app, key);
  }
}

export async function toggleSceneProbe(app, key, create, prepare = null) {
  const label = PROBE_UI[key];
  const setResult = (result) => app.shell['set' + label + 'Result'](result);
  const setBusy = (busy) => app.shell['set' + label + 'Busy'](busy);
  const pending = pendingProbes(app);
  if (pending.has(key) || removeProbe(app, key)) return;
  const lab = app.lab;
  const renderer = lab?.renderer || lab?.left?.renderer;
  const scene = lab?.scene || lab?.left?.scene;
  if (!renderer || !scene) return setResult({ supported: false, reason: 'renderer-or-scene-unavailable' });
  const version = app.activationVersion;
  const token = Symbol(key);
  const current = () => pending.get(key) === token && app.lab === lab && app.activationVersion === version;
  pending.set(key, token);
  setBusy(true);
  let result;
  try {
    result = await create(renderer);
    if (!current()) { result.dispose?.(); return; }
    if (result.supported) {
      prepare?.(result);
      scene.add(result.mesh);
      app[key] = { result, scene };
    }
    setResult(result);
  } catch (error) {
    if (result?.supported && app[key]?.result !== result) {
      scene.remove(result.mesh);
      result.dispose?.();
    }
    if (current()) setResult({ supported: true, passed: false, reason: error?.message || String(error) });
  } finally {
    if (pending.get(key) === token) {
      pending.delete(key);
      setBusy(false);
    }
  }
}

export async function initializeLabCandidate(candidate, isCurrent) {
  try {
    await candidate.init?.();
  } catch (error) {
    await candidate.dispose?.();
    if (isCurrent()) throw error;
    return false;
  }
  if (!isCurrent()) {
    await candidate.dispose?.();
    return false;
  }
  return true;
}

export const DEBUG_SETTERS = Object.freeze({
  native:'setNativeDebug', manifest:'setManifestDebug', difference:'setDifferenceDebug',
  normalized:'setNormalizedDebug', velocity:'setVelocityDebug', joint:'setJointDebug',
  contact:'setContactDebug', bounds:'setBoundsDebug', ray:'setRayDebug',
  'spatial-query':'setSpatialQueryDebug', navmesh:'setNavMeshDebug', path:'setPathDebug',
  endpoints:'setEndpointsDebug', obstacles:'setObstaclesDebug',
  'interaction-los':'setInteractionLosDebug', 'interaction-support':'setInteractionSupportDebug',
  'interaction-state':'setInteractionStateDebug', 'agent-tool':'setAgentToolDebug',
  labels:'setWorldLabelsVisible', grid:'setGridVisible'
});

export function applyLabDebugLayers(lab, refs) {
  for (const [layer, setter] of Object.entries(DEBUG_SETTERS)) {
    const input = refs[`${layer}-debug`];
    if (input) lab[setter]?.(input.checked);
  }
}
