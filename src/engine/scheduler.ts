import { InvariantError, SimulationLimitError } from './errors.ts';
import { BinaryMinHeap } from './heap.ts';

/** Order of events sharing a timestamp: deadlines, then transitions, then user starts. */
export const PRIORITY = { deadline: 0, transition: 1, start: 2 } as const;
export type Priority = (typeof PRIORITY)[keyof typeof PRIORITY];

interface Scheduled<E> {
  readonly timeUs: number;
  readonly priority: Priority;
  readonly sequence: number;
  readonly event: E;
}

function firesBefore(a: Scheduled<unknown>, b: Scheduled<unknown>): boolean {
  if (a.timeUs !== b.timeUs) return a.timeUs < b.timeUs;
  if (a.priority !== b.priority) return a.priority < b.priority;
  return a.sequence < b.sequence;
}

export interface SchedulerLimits {
  readonly maxEvents: number;
  readonly maxPendingEvents: number;
}

/** Virtual clock plus the pending-event heap. Time is integer microseconds. */
export class Scheduler<E> {
  private readonly heap = new BinaryMinHeap<Scheduled<E>>(firesBefore);
  private readonly limits: SchedulerLimits;
  private sequence = 0;
  private clockUs = 0;
  private processedCount = 0;
  private peakPendingCount = 0;

  constructor(limits: SchedulerLimits) {
    this.limits = limits;
  }

  get nowUs(): number {
    return this.clockUs;
  }
  get processed(): number {
    return this.processedCount;
  }
  get pending(): number {
    return this.heap.size;
  }
  get peakPending(): number {
    return this.peakPendingCount;
  }

  schedule(timeUs: number, priority: Priority, event: E): void {
    if (!Number.isSafeInteger(timeUs)) throw new InvariantError(`unsafe event time ${timeUs}`);
    if (timeUs < this.clockUs) {
      throw new InvariantError(`event at ${timeUs}us scheduled in the past of ${this.clockUs}us`);
    }
    if (this.heap.size >= this.limits.maxPendingEvents) {
      throw new SimulationLimitError(
        'pending_events',
        `More than ${this.limits.maxPendingEvents} pending events. Reduce virtual_users or request_timeout_ms.`,
      );
    }
    this.heap.push({ timeUs, priority, sequence: this.sequence, event });
    this.sequence += 1;
    if (this.heap.size > this.peakPendingCount) this.peakPendingCount = this.heap.size;
  }

  /**
   * The dispatch loop shared by the simulator and the analytical oracle. Handles events until
   * `isDone()`, the heap is empty, or `budget` events ran. Returns true when finished.
   */
  run(handle: (event: E) => void, isDone: () => boolean, budget: number): boolean {
    for (let i = 0; i < budget; i += 1) {
      if (isDone()) return true;
      const next = this.heap.pop();
      if (next === undefined) return true;
      if (this.processedCount >= this.limits.maxEvents) {
        throw new SimulationLimitError(
          'processed_events',
          `More than ${this.limits.maxEvents} events. Reduce virtual_users or duration_seconds, or raise think_time_ms.`,
        );
      }
      this.processedCount += 1;
      this.clockUs = next.timeUs;
      handle(next.event);
    }
    return isDone() || this.heap.size === 0;
  }
}
