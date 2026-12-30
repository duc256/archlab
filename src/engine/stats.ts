import { errorRatePercent, nearestRank } from '../domain/metrics.ts';
import type { Counts, Metrics } from '../domain/types.ts';

/**
 * window-cohort-v1. Latency and errors cover requests STARTED in [W, W+D).
 * Throughput covers successes COMPLETED in [W, W+D), whenever they started.
 */
export class CohortStats {
  private readonly startUs: number;
  private readonly endUs: number;
  private readonly latenciesUs: number[] = [];
  private attempted = 0;
  private timeouts = 0;
  private windowSuccesses = 0;

  constructor(warmupUs: number, measureUs: number) {
    this.startUs = warmupUs;
    this.endUs = warmupUs + measureUs;
  }

  inWindow(timeUs: number): boolean {
    return timeUs >= this.startUs && timeUs < this.endUs;
  }

  started(atUs: number): void {
    if (this.inWindow(atUs)) this.attempted += 1;
  }

  succeeded(startedUs: number, nowUs: number): void {
    if (this.inWindow(nowUs)) this.windowSuccesses += 1;
    if (this.inWindow(startedUs)) this.latenciesUs.push(nowUs - startedUs);
  }

  timedOut(startedUs: number): void {
    if (this.inWindow(startedUs)) this.timeouts += 1;
  }

  /** Timeouts are the only failure the v1 model can produce. */
  counts(): Counts {
    return {
      attempted: this.attempted,
      successful: this.latenciesUs.length,
      failed: this.timeouts,
      timeouts: this.timeouts,
      window_successful_completions: this.windowSuccesses,
    };
  }

  metrics(): Metrics {
    const counts = this.counts();
    const sorted = Float64Array.from(this.latenciesUs).sort();
    const percentileMs = (percent: number): number | null => {
      const us = nearestRank(sorted, percent);
      return us === null ? null : us / 1000;
    };
    return {
      successful_throughput_rps:
        (counts.window_successful_completions * 1_000_000) / (this.endUs - this.startUs),
      p50_latency_ms: percentileMs(50),
      p95_latency_ms: percentileMs(95),
      p99_latency_ms: percentileMs(99),
      error_rate_percent: errorRatePercent(counts),
    };
  }
}
