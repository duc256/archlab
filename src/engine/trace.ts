import { mix32 } from '../domain/rng.ts';

export type TraceType =
  | 'start'
  | 'arrive'
  | 'queued'
  | 'granted'
  | 'service_end'
  | 'pool_released'
  | 'routed'
  | 'success'
  | 'timeout';

export interface TraceEvent {
  readonly time_us: number;
  readonly request_id: number;
  readonly user: number;
  readonly type: TraceType;
  readonly resource: string | null;
}

export interface TraceSummary {
  readonly enabled: boolean;
  /** About one request in this many is sampled. */
  readonly sample_every: number;
  readonly sampled_requests: number;
  readonly retained_events: number;
  /** Events of sampled requests that did not fit. */
  readonly dropped_events: number;
  readonly max_events: number;
  readonly truncated: boolean;
}

/**
 * Bounded event trace. Requests are sampled by a hash of their ID, which touches no RNG stream
 * and does not alias with the user order. Tracing only observes; it never changes a run.
 */
export class TraceRecorder {
  readonly events: TraceEvent[] = [];
  private readonly enabled: boolean;
  private readonly sampleEvery: number;
  private readonly maxEvents: number;
  private sampledRequests = 0;
  private dropped = 0;

  constructor(enabled: boolean, sampleEvery: number, maxEvents: number) {
    this.enabled = enabled;
    this.sampleEvery = sampleEvery;
    this.maxEvents = maxEvents;
  }

  /** Decides once, at request start, whether a request is traced. */
  sample(requestId: number): boolean {
    if (!this.enabled || mix32(requestId ^ 0x7472_6163) % this.sampleEvery !== 0) return false;
    this.sampledRequests += 1;
    return true;
  }

  record(timeUs: number, requestId: number, user: number, type: TraceType, resource: string | null): void {
    if (this.events.length >= this.maxEvents) {
      this.dropped += 1;
      return;
    }
    this.events.push({ time_us: timeUs, request_id: requestId, user, type, resource });
  }

  summary(): TraceSummary {
    return {
      enabled: this.enabled,
      sample_every: this.sampleEvery,
      sampled_requests: this.sampledRequests,
      retained_events: this.events.length,
      dropped_events: this.dropped,
      max_events: this.maxEvents,
      truncated: this.dropped > 0,
    };
  }
}
