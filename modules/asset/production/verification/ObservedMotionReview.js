const near = (a,b) => a.length===b.length && a.every((v,i)=>Math.abs(v-b[i])<1e-4);

/** Optional source-constrained review; not a general inference of real machinery. */
export function assertObservedMotionReview(proposal,review) {
  for (const part of review.parts) {
    if (!part.motionHypothesisId) continue;
    const candidate=proposal.kinematics.hypotheses.find(h=>h.id===part.motionHypothesisId);
    const joint=part.joint, frame=candidate?.reviewFrame;
    const reject=code=>{throw Object.assign(new Error(code),{code});};
    if (!candidate || candidate.source!=='gltf-animation' || candidate.node!==part.node)
      reject('MOTION_EVIDENCE_MISMATCH');
    if (!frame || part.parent!==frame.parent) reject('MOTION_EVIDENCE_FRAME_UNSUPPORTED');
    const axis=joint.axis.map(v=>v/Math.hypot(...joint.axis));
    if (joint.type!==candidate.jointType || !near(axis,candidate.axisWorld)
      || !near(joint.parentAnchor,frame.parentAnchor) || !near(joint.childAnchor,frame.childAnchor)
      || joint.limits[0]<candidate.limits[0]-1e-4 || joint.limits[1]>candidate.limits[1]+1e-4)
      reject('MOTION_EVIDENCE_MISMATCH');
  }
}
