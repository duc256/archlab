import type { Counts, Metrics, SuccessCriteria } from './types.ts';

/** Nearest rank on an ascending array: element ceil(p*n), one-indexed. Null when empty. */
export function nearestRank(sorted: ArrayLike<number>, percent: number): number | null {
  if (sorted.length === 0) return null;
  // Integer percent keeps ceil exact (0.95 * 20 is not exactly 19 in floating point).
  const rank = Math.ceil((percent * sorted.length) / 100);
  return sorted[rank - 1] ?? null;
}

export function errorRatePercent(counts: Pick<Counts, 'attempted' | 'failed'>): number | null {
  return counts.attempted === 0 ? null : (100 * counts.failed) / counts.attempted;
}

export function evaluateCriteria(metrics: Metrics, criteria: SuccessCriteria): 'pass' | 'fail' {
  const pass =
    metrics.p95_latency_ms !== null &&
    metrics.error_rate_percent !== null &&
    metrics.successful_throughput_rps >= criteria.min_throughput_rps &&
    metrics.p95_latency_ms <= criteria.max_p95_latency_ms &&
    metrics.error_rate_percent <= criteria.max_error_rate_percent;
  return pass ? 'pass' : 'fail';
}
