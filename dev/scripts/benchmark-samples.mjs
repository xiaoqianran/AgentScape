/** Nearest-rank percentiles for one nonempty set of elapsed times (ms). */
export function summarizeDurations(samples) {
  if (!samples.length || samples.some(ms => !Number.isFinite(ms) || ms < 0)) {
    throw new RangeError('Expected nonempty, finite, nonnegative duration samples');
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = fraction => sorted[Math.ceil(sorted.length * fraction) - 1];
  return { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: sorted.at(-1) };
}
