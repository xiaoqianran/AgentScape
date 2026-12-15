// Analytic two-bone IK: given root position, segment lengths, target and a
// pole direction, solve the elbow/knee position. Pure math, deterministic;
// unreachable targets are clamped to full extension and flagged, so callers
// can decide to step closer instead of silently stretching.
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = a => Math.hypot(a[0], a[1], a[2]);
const normalize = a => { const l = length(a); return l < 1e-9 ? null : scale(a, 1 / l); };

export function solveTwoBoneIk({ root, upperLength, lowerLength, target, pole = [0, 0, -1] }) {
  if (![root, target].every(v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)))
    throw new TypeError('root and target must be finite [x,y,z]');
  if (!(upperLength > 0) || !(lowerLength > 0))
    throw new TypeError('segment lengths must be positive');
  const toTarget = sub(target, root);
  const distance = length(toTarget);
  const maxReach = upperLength + lowerLength;
  const minReach = Math.abs(upperLength - lowerLength);
  const reachable = distance <= maxReach + 1e-9 && distance >= minReach - 1e-9;
  const clamped = Math.min(Math.max(distance, minReach + 1e-6), maxReach - 1e-6);
  const direction = normalize(toTarget) || [0, 0, -1];
  const end = add(root, scale(direction, clamped));
  // Law of cosines: projection of the elbow onto the root->end axis.
  const along = (upperLength ** 2 - lowerLength ** 2 + clamped ** 2) / (2 * clamped);
  const height = Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2));
  // Bend direction: pole component perpendicular to the axis.
  let bend = sub(pole, scale(direction, dot(pole, direction)));
  bend = normalize(bend) || normalize([direction[1], -direction[0], 0]) || [0, 1, 0];
  const joint = add(add(root, scale(direction, along)), scale(bend, height));
  return { joint, end, reachable, distance, maxReach };
}
