// Oriented bounding box fit via PCA: tighter colliders than AABB for rotated
// parts. Returns center, orthonormal axes, half extents, and the volume ratio
// vs the AABB as a quality metric (lower = tighter).
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = a => { const l = Math.hypot(...a); return l < 1e-12 ? null : a.map(v => v / l); };

function dominantEigenvector(matrix, seed) {
  let v = normalize(seed) || [1, 0, 0];
  for (let i = 0; i < 64; i++) {
    const next = normalize([
      dot(matrix[0], v), dot(matrix[1], v), dot(matrix[2], v)]);
    if (!next) return v;
    if (Math.abs(dot(next, v)) > 1 - 1e-10) return next;
    v = next;
  }
  return v;
}

export function fitObb(points) {
  if (!Array.isArray(points) || points.length < 4
    || points.some(p => !Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)))
    throw new TypeError('points must be at least 4 finite [x,y,z]');
  const center = [0, 1, 2].map(axis =>
    points.reduce((sum, p) => sum + p[axis], 0) / points.length);
  const covariance = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) {
    const d = sub(p, center);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) covariance[i][j] += d[i] * d[j];
  }
  const axis0 = dominantEigenvector(covariance, [1, 0.3, 0.1]);
  // Deflate and find the second axis, third by cross product.
  const lambda = dot(axis0, [dot(covariance[0], axis0), dot(covariance[1], axis0), dot(covariance[2], axis0)]);
  const deflated = covariance.map((row, i) => row.map((v, j) => v - lambda * axis0[i] * axis0[j]));
  let axis1 = dominantEigenvector(deflated, [0.1, 1, 0.3]);
  axis1 = normalize(sub(axis1, axis0.map(v => v * dot(axis1, axis0)))) || normalize(cross(axis0, [0, 1, 0])) || [0, 1, 0];
  const axis2 = normalize(cross(axis0, axis1)) || [0, 0, 1];
  const axes = [axis0, axis1, axis2];
  const halfExtents = axes.map(axis => {
    let min = Infinity, max = -Infinity;
    for (const p of points) {
      const projected = dot(sub(p, center), axis);
      min = Math.min(min, projected); max = Math.max(max, projected);
    }
    return (max - min) / 2;
  });
  // Recenter along axes so extents are symmetric.
  const obbCenter = [...center];
  axes.forEach((axis, i) => {
    let min = Infinity, max = -Infinity;
    for (const p of points) {
      const projected = dot(sub(p, center), axis);
      min = Math.min(min, projected); max = Math.max(max, projected);
    }
    const shift = (min + max) / 2;
    for (let k = 0; k < 3; k++) obbCenter[k] += axis[k] * shift;
  });
  const volume = 8 * halfExtents[0] * halfExtents[1] * halfExtents[2];
  const aabbVolume = [0, 1, 2].reduce((acc, axis) => {
    const values = points.map(p => p[axis]);
    return acc * (Math.max(...values) - Math.min(...values));
  }, 1);
  if (volume > aabbVolume) {
    // Degenerate covariance (equal eigenvalues) can make PCA axes worse than
    // axis-aligned; never return a collider looser than the AABB.
    const mins = [0, 1, 2].map(axis => Math.min(...points.map(p => p[axis])));
    const maxs = [0, 1, 2].map(axis => Math.max(...points.map(p => p[axis])));
    return { center: mins.map((v, i) => (v + maxs[i]) / 2),
      axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      halfExtents: mins.map((v, i) => (maxs[i] - v) / 2),
      volume: aabbVolume, aabbVolume, volumeRatio: 1, fallback: 'aabb' };
  }
  return { center: obbCenter, axes, halfExtents, volume,
    aabbVolume, volumeRatio: aabbVolume > 0 ? volume / aabbVolume : 1 };
}
