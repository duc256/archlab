import type { Diagnostics } from '../engine/report.ts';
import type { TraceEvent } from '../engine/trace.ts';

/**
 * Turns the recorded trace into request timelines. Every position shown comes from two recorded
 * events; nothing is invented for requests that were not sampled or whose events were dropped.
 */
export type Segment =
  | { readonly kind: 'travel'; readonly fromUs: number; readonly toUs: number; readonly source: string; readonly target: string }
  | { readonly kind: 'waiting' | 'processing'; readonly fromUs: number; readonly toUs: number; readonly node: string };

export interface Timeline {
  readonly requestId: number;
  readonly startUs: number;
  readonly endUs: number;
  /** `unknown`: the trace buffer filled up before this request ended. */
  readonly outcome: 'success' | 'timeout' | 'unknown';
  readonly segments: readonly Segment[];
}

export interface Playback {
  /** Ordered by start time. */
  readonly timelines: readonly Timeline[];
  readonly durationUs: number;
  readonly longestUs: number;
  /** Sorted end times by outcome, for running totals. */
  readonly successEnds: readonly number[];
  readonly timeoutEnds: readonly number[];
  readonly incomplete: number;
}

const nodeOf = (resource: string | null): string => (resource ?? '').replace('.pool', '');

type OpenSegment =
  | { kind: 'travel'; fromUs: number; source: string; target: string }
  | { kind: 'waiting' | 'processing'; fromUs: number; node: string };

function buildTimeline(events: readonly TraceEvent[]): Timeline | null {
  const first = events[0];
  const last = events.at(-1);
  if (first?.type !== 'start' || last === undefined) return null;
  const segments: Segment[] = [];
  let open: OpenSegment | null = { kind: 'travel', fromUs: first.time_us, source: 'traffic', target: 'balancer' };
  let api = '';
  let databaseDone = false;
  let outcome: Timeline['outcome'] = 'unknown';
  const begin = (next: OpenSegment | null, atUs: number): void => {
    if (open !== null && atUs > open.fromUs) segments.push({ ...open, toUs: atUs });
    open = next;
  };
  for (const { type, time_us: at, resource } of events.slice(1)) {
    const node = nodeOf(resource);
    switch (type) {
      case 'arrive':
        begin(null, at);
        break;
      case 'queued':
        begin({ kind: 'waiting', fromUs: at, node }, at);
        break;
      case 'granted':
        // A connection is a concurrency permit: the request leaves for the database at once.
        begin(
          resource !== node
            ? { kind: 'travel', fromUs: at, source: node, target: 'db' }
            : { kind: 'processing', fromUs: at, node },
          at,
        );
        break;
      case 'routed':
        api = node;
        begin({ kind: 'travel', fromUs: at, source: 'balancer', target: api }, at);
        break;
      case 'service_end':
        if (node === 'db') {
          databaseDone = true;
          begin({ kind: 'travel', fromUs: at, source: 'db', target: api }, at);
        } else if (!databaseDone) {
          begin(null, at); // followed at once by `routed` or by arrival at the pool
        } else {
          begin({ kind: 'travel', fromUs: at, source: node, target: node === 'balancer' ? 'traffic' : 'balancer' }, at);
        }
        break;
      case 'success':
      case 'timeout':
        begin(null, at);
        outcome = type;
        break;
      case 'pool_released':
      case 'start':
        break;
    }
  }
  return { requestId: first.request_id, startUs: first.time_us, endUs: last.time_us, outcome, segments };
}

export function buildPlayback(diagnostics: Diagnostics, runEndUs: number): Playback {
  const byRequest = new Map<number, TraceEvent[]>();
  for (const event of diagnostics.trace) {
    const list = byRequest.get(event.request_id);
    if (list === undefined) byRequest.set(event.request_id, [event]);
    else list.push(event);
  }
  const timelines = [...byRequest.values()]
    .map(buildTimeline)
    .filter((t) => t !== null)
    .sort((a, b) => a.startUs - b.startUs || a.requestId - b.requestId);
  const ends = (outcome: Timeline['outcome']): number[] =>
    timelines.filter((t) => t.outcome === outcome).map((t) => t.endUs).sort((a, b) => a - b);
  return {
    timelines,
    durationUs: runEndUs,
    longestUs: timelines.reduce((max, t) => Math.max(max, t.endUs - t.startUs), 0),
    successEnds: ends('success'),
    timeoutEnds: ends('timeout'),
    incomplete: timelines.filter((t) => t.outcome === 'unknown').length,
  };
}

/** Number of values <= limit in an ascending array. */
export function countUpTo(sorted: readonly number[], limit: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? Infinity) <= limit) low = middle + 1;
    else high = middle;
  }
  return low;
}

export type Token = { readonly requestId: number } & (
  | { readonly state: 'travel'; readonly source: string; readonly target: string; readonly progress: number }
  | { readonly state: 'waiting' | 'processing' | 'success' | 'timeout'; readonly node: string; readonly slot: number }
);

export interface Frame {
  readonly tokens: readonly Token[];
  /** Sampled requests in flight that are counted but not drawn. */
  readonly hidden: number;
  readonly inFlight: number;
  readonly completed: number;
  readonly timedOut: number;
  /** Sampled requests per component. */
  readonly nodes: ReadonlyMap<string, { readonly waiting: number; readonly processing: number }>;
}

export const MAX_TOKENS = 160;
export const MAX_TOKENS_PER_GROUP = 22;

const lastNode = (segments: readonly Segment[]): string => {
  const last = segments.at(-1);
  if (last === undefined) return 'traffic';
  return last.kind === 'travel' ? last.source : last.node;
};

/**
 * The state at one virtual instant. Finished requests stay visible for `lingerUs`. Work is bounded
 * by the sampled requests in flight, and drawing by MAX_TOKENS, whatever the run's event count.
 */
export function frameAt(playback: Playback, timeUs: number, lingerUs: number): Frame {
  const { timelines, longestUs } = playback;
  const tokens: Token[] = [];
  const nodes = new Map<string, { waiting: number; processing: number }>();
  const groupSizes = new Map<string, number>();
  let inFlight = 0;
  let hidden = 0;

  const place = (requestId: number, state: 'waiting' | 'processing' | 'success' | 'timeout', node: string): boolean => {
    const key = `${node}/${state}`;
    const slot = groupSizes.get(key) ?? 0;
    groupSizes.set(key, slot + 1);
    if (slot >= MAX_TOKENS_PER_GROUP || tokens.length >= MAX_TOKENS) return false;
    tokens.push({ requestId, state, node, slot });
    return true;
  };

  // Timelines are sorted by start, so everything relevant lies in one contiguous range.
  let low = 0;
  let high = timelines.length;
  const earliest = timeUs - longestUs - lingerUs;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((timelines[middle]?.startUs ?? Infinity) < earliest) low = middle + 1;
    else high = middle;
  }
  for (let i = low; i < timelines.length; i += 1) {
    const t = timelines[i];
    if (t === undefined || t.startUs > timeUs) break;
    if (timeUs >= t.endUs) {
      if (t.outcome === 'unknown' || timeUs > t.endUs + lingerUs) continue;
      place(t.requestId, t.outcome, t.outcome === 'success' ? 'traffic' : lastNode(t.segments));
      continue;
    }
    inFlight += 1;
    const segment = t.segments.find((s) => timeUs >= s.fromUs && timeUs < s.toUs);
    if (segment === undefined) continue;
    if (segment.kind === 'travel') {
      if (tokens.length >= MAX_TOKENS) {
        hidden += 1;
        continue;
      }
      const progress = (timeUs - segment.fromUs) / (segment.toUs - segment.fromUs);
      tokens.push({ requestId: t.requestId, state: 'travel', source: segment.source, target: segment.target, progress });
      continue;
    }
    const counts = nodes.get(segment.node) ?? { waiting: 0, processing: 0 };
    counts[segment.kind] += 1;
    nodes.set(segment.node, counts);
    if (!place(t.requestId, segment.kind, segment.node)) hidden += 1;
  }
  return {
    tokens,
    hidden,
    inFlight,
    completed: countUpTo(playback.successEnds, timeUs),
    timedOut: countUpTo(playback.timeoutEnds, timeUs),
    nodes,
  };
}

/** Start of the next sampled request when none is in flight at `timeUs`; otherwise null. */
export function nextActivity(playback: Playback, timeUs: number, lingerUs: number): number | null {
  if (frameAt(playback, timeUs, lingerUs).tokens.length > 0) return null;
  return playback.timelines.find((t) => t.startUs > timeUs)?.startUs ?? playback.durationUs;
}

/** Virtual microseconds that pass per real second. */
export const SPEEDS_US = [500, 2_000, 10_000, 50_000, 250_000, 1_000_000, 5_000_000] as const;

/** The speed at which a typical sampled request takes about three seconds to watch. */
export function suggestedSpeed(playback: Playback): number {
  const durations = playback.timelines.map((t) => t.endUs - t.startUs).sort((a, b) => a - b);
  const target = (durations[durations.length >> 1] ?? 6_000) / 3;
  return SPEEDS_US.reduce<number>(
    (best, s) => (Math.abs(Math.log(s / target)) < Math.abs(Math.log(best / target)) ? s : best),
    SPEEDS_US[0],
  );
}
