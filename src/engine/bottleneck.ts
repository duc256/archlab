import type { ResourceReport } from './simulation.ts';

export interface BottleneckAssessment {
  readonly verdict: 'candidate' | 'multiple_candidates' | 'inconclusive';
  readonly candidates: readonly string[];
  readonly explanation: string;
}

const BUSY_THRESHOLD = 0.85;
const QUEUE_THRESHOLD = 1;
const TIE_MARGIN = 0.05;

/** Heuristic only: high sustained modeled busy fraction together with a standing queue. */
export function assessBottleneck(resources: readonly ResourceReport[]): BottleneckAssessment {
  const saturated = resources.filter(
    (r) => r.modeled_busy_fraction >= BUSY_THRESHOLD && r.mean_queue_length >= QUEUE_THRESHOLD,
  );
  if (saturated.length === 0) {
    const queued = resources.filter((r) => r.mean_queue_length >= QUEUE_THRESHOLD);
    return {
      verdict: 'inconclusive',
      candidates: [],
      explanation:
        queued.length > 0
          ? `Queues formed at ${queued.map((r) => r.id).join(', ')}, but not with a busy fraction of at least ` +
            `${BUSY_THRESHOLD * 100}% over the whole window. Load may be arriving in bursts or timing out in the queue.`
          : `No resource had a standing queue (mean length >= ${QUEUE_THRESHOLD}). ` +
            'Throughput may be limited by the workload itself.',
    };
  }
  const top = Math.max(...saturated.map((r) => r.modeled_busy_fraction));
  const candidates = saturated.filter((r) => top - r.modeled_busy_fraction <= TIE_MARGIN);
  const ids = candidates.map((r) => r.id);
  const poolNote = candidates.some((r) => r.kind === 'connection_pool')
    ? ' A pool is a concurrency gate: it also stays full when something downstream is slow.'
    : '';
  return {
    verdict: ids.length === 1 ? 'candidate' : 'multiple_candidates',
    candidates: ids,
    explanation: `High modeled busy fraction with a standing queue: ${ids.join(', ')}. This is a heuristic, not proof of cause.${poolNote}`,
  };
}
