import { assetAdmission } from '../../asset/model/admission.js';

function coversActions(report, name, part) {
  const proof = report.parts?.find(entry => entry.part === name && entry.ok === true);
  return proof && Object.entries(part.targets || {}).every(([action, target]) =>
    proof.actions?.some(item => item.action === action && item.target === target && item.ok === true));
}

// Share isolated verification across instances only within this build.
// Never write a scene-specific admission decision back to the asset registry.
export async function verifyBuildAsset(assets, assetId, manifest, checks) {
  if (!assets.verifyArticulation || !assetAdmission(manifest).reasons.includes('ARTICULATION_UNVERIFIED')) return manifest;
  const joints = Object.entries(manifest.parts || {}).filter(([, part]) =>
    part.joint?.type && part.joint.type !== 'fixed' && part.physics);
  if (!joints.length) return manifest;
  if (!checks.has(assetId)) {
    try {
      const report = await assets.verifyArticulation(assetId, { requireRegistration:true, requireSettled:true });
      const complete = report?.assetId === assetId && report.tested === joints.length &&
        Array.isArray(report.parts) && report.parts.length === joints.length &&
        (report.ok === false || joints.every(([name, part]) => coversActions(report, name, part)));
      checks.set(assetId, complete ? report : { assetId, ok:false, reason:'INVALID_ARTICULATION_REPORT' });
    } catch (error) {
      checks.set(assetId, { assetId, ok:false, reason:error?.code || 'ARTICULATION_CHECK_UNAVAILABLE' });
    }
  }
  const report = checks.get(assetId);
  if (!report.tested) return manifest;
  return { ...manifest, verification:{ ...manifest.verification, articulation:report } };
}

// Check the final scene after relation placement and repair. Isolated joint
// verification cannot see other objects standing in a door's path.
export function verifyArticulatedLayout(runtime, layout, reports) {
  if (layout.status !== 'provisional' || !runtime.physics?.articulationWorldCounterfactual) return;
  for (const placement of layout.placements) {
    if (placement.coverage !== 'root-only' || !runtime.store.has(placement.id)) continue;
    const { id, assetId } = placement;
    const record = runtime.store.get(id);
    if (record.assetId !== assetId) continue;
    const report = reports.get(assetId) ?? record.manifest.verification?.articulation;
    if (report?.ok !== true || report.assetId !== assetId || !Array.isArray(report.parts)) continue;
    const parts = Object.entries(record.manifest.parts || {}).filter(([, part]) => part.physics?.colliders?.length);
    const checks = [];
    placement.motionChecks = checks;
    // Collect every blocker before planning a joint move.
    const results = parts.map(([name, part]) => {
      const targets = Object.entries(part.targets || {});
      if (!targets.length || !coversActions(report, name, part)) return false;
      return targets.map(([action, target]) => {
        const pose = runtime.physics.articulationColliderPoses?.(id, name, target);
        if (!pose?.checked || pose.colliders.filter(c => !c.partName || c.partName === name).length !== part.physics.colliders.length) return false;
        const sweep = runtime.physics.articulationWorldCounterfactual(id, name, target);
        const blockers = sweep.actionEnvelope?.blockers;
        const passed = sweep.checked === true && sweep.samples?.count >= 2 &&
          Array.isArray(blockers) && blockers.length === 0;
        checks.push({ part:name, action, target, samples:sweep.samples?.count, blockers, passed, reason:sweep.reason });
        return passed;
      }).every(Boolean);
    });
    if (!results.length || !results.every(Boolean)) continue;
    placement.coverage = 'root-and-sampled-motion';
    layout.issues = layout.issues.filter(issue =>
      issue.id !== id || issue.reason !== 'ARTICULATED_LAYOUT_ROOT_ONLY');
  }
  if (layout.reason === 'LAYOUT_PROVISIONAL' && !layout.issues.length &&
      layout.placements.some(item => item.coverage === 'root-and-sampled-motion') &&
      layout.placements.every(item => item.coverage !== 'root-only')) {
    layout.status = 'ready';
    layout.reason = null;
  }
}
