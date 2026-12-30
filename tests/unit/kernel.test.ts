import { describe, expect, it } from 'vitest';
import { InvariantError, SimulationLimitError } from '../../src/engine/errors.ts';
import { BinaryMinHeap } from '../../src/engine/heap.ts';
import { LevelTracker, makeWindow } from '../../src/engine/levelTracker.ts';
import { cpuSpec, serviceDurationUs } from '../../src/engine/plan.ts';
import { SlotResource, type SlotJob, type WaitNode } from '../../src/engine/resource.ts';
import { PRIORITY, Scheduler, type Priority } from '../../src/engine/scheduler.ts';
import { CohortStats } from '../../src/engine/stats.ts';
import { testRandom } from './helpers.ts';

const LIMITS = { maxEvents: 1e6, maxPendingEvents: 1e6 };

describe('heap', () => {
  it('sorts like a reference sort under interleaved pushes and pops', () => {
    const random = testRandom(1);
    const heap = new BinaryMinHeap<number>((a, b) => a < b);
    let reference: number[] = [];
    for (let i = 0; i < 20_000; i += 1) {
      if (random(3) > 0) {
        const value = random(500);
        heap.push(value);
        reference.push(value);
      } else {
        reference.sort((a, b) => a - b);
        expect(heap.pop()).toBe(reference[0]);
        reference = reference.slice(1);
      }
      if (reference.length > 60) while (reference.length > 0) {
        reference.sort((a, b) => a - b);
        expect(heap.pop()).toBe(reference.shift());
      }
      expect(heap.size).toBe(reference.length);
    }
  });
  it('is empty at the edges', () => {
    const heap = new BinaryMinHeap<number>((a, b) => a < b);
    expect(heap.pop()).toBeUndefined();
    heap.push(1);
    expect([heap.pop(), heap.pop(), heap.size]).toEqual([1, undefined, 0]);
  });
});

describe('scheduler', () => {
  it('orders by time, then priority, then insertion', () => {
    const s = new Scheduler<string>(LIMITS);
    const add = (t: number, p: Priority, e: string) => { s.schedule(t, p, e); };
    add(5, PRIORITY.start, 'start-a'); add(5, PRIORITY.transition, 'move-a'); add(5, PRIORITY.deadline, 'deadline');
    add(5, PRIORITY.start, 'start-b'); add(5, PRIORITY.transition, 'move-b'); add(4, PRIORITY.start, 'earlier');
    const seen: string[] = [];
    expect(s.run((e) => { seen.push(e); }, () => false, 100)).toBe(true);
    expect(seen).toEqual(['earlier', 'deadline', 'move-a', 'move-b', 'start-a', 'start-b']);
    expect(s.nowUs).toBe(5);
  });
  it('rejects the past and unsafe times', () => {
    const s = new Scheduler<number>(LIMITS);
    s.schedule(10, 1, 0);
    s.run(() => { expect(() => { s.schedule(9, 1, 0); }).toThrow(InvariantError); }, () => false, 1);
    for (const bad of [NaN, Infinity, 10.5, 2 ** 53]) expect(() => { s.schedule(bad, 1, 0); }).toThrow(InvariantError);
  });
  it('enforces event and pending caps', () => {
    const s = new Scheduler<number>({ maxEvents: 2, maxPendingEvents: 3 });
    for (let i = 0; i < 3; i += 1) s.schedule(i, 1, i);
    expect(() => { s.schedule(3, 1, 3); }).toThrow(SimulationLimitError);
    expect(() => s.run(() => undefined, () => false, 10)).toThrow(SimulationLimitError);
    expect(s.processed).toBe(2);
  });
});

interface Job extends SlotJob<Job> { name: string; waiting: WaitNode<Job> | null }
const job = (name: string, deadlineUs = Infinity): Job => ({ name, deadlineUs, waiting: null });

describe('slot resource', () => {
  const setup = (slots: number, endUs = 100) => {
    const granted: string[] = [];
    const r = new SlotResource<Job>('r', slots, makeWindow(0, endUs, 600), (j) => { granted.push(j.name); });
    return { r, granted };
  };
  it('is FIFO and never exceeds capacity', () => {
    const { r, granted } = setup(2);
    for (const n of ['a', 'b', 'c', 'd', 'e']) r.acquire(job(n), 0);
    expect(granted).toEqual(['a', 'b']);
    r.release(1); r.release(2);
    expect(granted).toEqual(['a', 'b', 'c', 'd']);
    expect([r.busyCount, r.queuedCount]).toEqual([2, 1]);
  });
  it.each([['head', 0], ['middle', 1], ['tail', 2]])('removes a waiter from the %s of the queue', (_n, index) => {
    const { r, granted } = setup(1);
    const waiters = ['b', 'c', 'd'].map((n) => job(n));
    r.acquire(job('a'), 0);
    for (const w of waiters) r.acquire(w, 0);
    const [gone] = waiters.splice(index, 1);
    if (gone === undefined) throw new Error('bad index');
    r.abandon(gone, 5);
    expect(() => { r.abandon(gone, 5); }).toThrow(InvariantError);
    r.acquire(job('e'), 6);
    for (let i = 0; i < 4; i += 1) r.release(10);
    expect(granted).toEqual(['a', ...waiters.map((w) => w.name), 'e']);
    expect([r.busyCount, r.queuedCount, r.waits.abandoned]).toEqual([0, 0, 1]);
    expect(() => { r.release(10); }).toThrow(InvariantError);
  });
  it('skips waiters whose deadline is now, and grants the next live one', () => {
    const { r, granted } = setup(1);
    r.acquire(job('a'), 0); r.acquire(job('expired', 10), 0); r.acquire(job('live', 11), 0);
    r.release(10);
    expect(granted).toEqual(['a', 'live']);
    expect(r.waits).toMatchObject({ arrivals: 3, granted: 2, abandoned: 1 });
  });
  it('rejects queueing twice', () => {
    const { r } = setup(1);
    const b = job('b');
    r.acquire(job('a'), 0); r.acquire(b, 0);
    expect(() => r.acquire(b, 0)).toThrow(InvariantError);
  });
});

/** Isolated single slot with fixed 10us service and optional deadlines, on the real kernel. */
function isolatedSlot(jobs: readonly Job[], endUs: number) {
  type Event = { kind: 'done'; job: Job } | { kind: 'deadline'; job: Job };
  const s = new Scheduler<Event>(LIMITS);
  const outcomes: Record<string, string[]> = {};
  const ended = new Set<Job>();
  const end = (j: Job, how: string) => { ended.add(j); (outcomes[j.name] ??= []).push(`${how}@${s.nowUs}`); };
  const r = new SlotResource<Job>('slot', 1, makeWindow(0, endUs, 600), (j) => {
    s.schedule(s.nowUs + 10, PRIORITY.transition, { kind: 'done', job: j });
  });
  for (const j of jobs) {
    if (Number.isFinite(j.deadlineUs)) s.schedule(j.deadlineUs, PRIORITY.deadline, { kind: 'deadline', job: j });
    r.acquire(j, 0);
  }
  s.run(({ kind, job: j }) => {
    if (ended.has(j)) return;
    if (kind === 'done') { end(j, 'success'); r.release(s.nowUs); return; }
    end(j, 'timeout');
    if (j.waiting === null) r.release(s.nowUs); else r.abandon(j, s.nowUs);
  }, () => false, 1000);
  r.busy.advance(endUs); r.queue.advance(endUs);
  return { outcomes, r };
}

describe('specified single-slot cases', () => {
  it('two simultaneous requests finish at 10 and 20 with exact areas over 30us', () => {
    const { outcomes, r } = isolatedSlot([job('a'), job('b')], 30);
    expect(outcomes).toEqual({ a: ['success@10'], b: ['success@20'] });
    expect([r.busy.areaUs, r.queue.areaUs, r.queue.peak]).toEqual([20, 10, 1]);
    expect(r.busy.areaUs / 30).toBeCloseTo(0.6667, 4);
    expect(r.queue.areaUs / 30).toBeCloseTo(0.3333, 4);
    expect(r.waits).toMatchObject({ granted: 2, totalWaitUs: 10, maxWaitUs: 10 });
  });
  it('a deadline tied with completion fails exactly once', () => {
    const { outcomes, r } = isolatedSlot([job('a', 10), job('b')], 30);
    expect(outcomes).toEqual({ a: ['timeout@10'], b: ['success@20'] });
    expect(r.busyCount).toBe(0);
  });
});

describe('level tracker', () => {
  it('clips to the window, counts idle time and carries level in', () => {
    const t = new LevelTracker(makeWindow(100, 200, 4));
    t.set(50, 2); t.set(150, 0); t.set(180, 1); t.set(250, 0);
    expect(t.areaUs).toBe(2 * 50 + 1 * 20);
    expect(t.peak).toBe(2);
    expect(t.binMeans()).toEqual([0, 2, 2, 0.4]);
  });
  it('excludes warmup peaks and changes at the window end', () => {
    const t = new LevelTracker(makeWindow(100, 200, 10));
    t.set(10, 9); t.set(100, 1); t.set(200, 50);
    expect([t.areaUs, t.peak]).toEqual([100, 1]);
  });
  it('handles a short last bin and the bin cap', () => {
    const w = makeWindow(0, 1000, 600);
    const t = new LevelTracker(w);
    t.set(0, 3); t.advance(5000);
    expect(t.binMeans()).toHaveLength(500);
    const short = new LevelTracker(makeWindow(0, 7, 2));
    short.set(0, 3); short.advance(7);
    expect(short.binMeans()).toEqual([3, 3]);
  });
});

describe('cohort statistics (microsecond fixture W=100, D=100)', () => {
  const run = (requests: readonly (readonly [number, number])[], timeoutUs = 50) => {
    const s = new CohortStats(100, 100);
    for (const [start, end] of requests) {
      s.started(start);
      if (end - start >= timeoutUs) s.timedOut(start); else s.succeeded(start, end);
    }
    return { counts: s.counts(), metrics: s.metrics() };
  };
  it('matches the specified warmup fixture', () => {
    const { counts, metrics } = run([[90, 110], [120, 150], [190, 210], [195, 245]]);
    expect(counts).toEqual({ attempted: 3, successful: 2, failed: 1, timeouts: 1, window_successful_completions: 2 });
    expect(metrics.p50_latency_ms).toBe(0.02);
    expect(metrics.p95_latency_ms).toBe(0.03);
    expect(metrics.p99_latency_ms).toBe(0.03);
    expect(metrics.error_rate_percent).toBe(100 / 3);
    expect(metrics.successful_throughput_rps).toBe(20_000);
  });
  it('includes W and excludes W+D', () => {
    expect(run([[99, 100]]).counts).toMatchObject({ attempted: 0, window_successful_completions: 1 });
    expect(run([[100, 101]]).counts).toMatchObject({ attempted: 1, successful: 1, window_successful_completions: 1 });
    expect(run([[199, 200]]).counts).toMatchObject({ attempted: 1, successful: 1, window_successful_completions: 0 });
    expect(run([[200, 201]]).counts).toMatchObject({ attempted: 0, window_successful_completions: 0 });
  });
  it('uses null for undefined metrics', () => {
    expect(run([]).metrics).toEqual({
      successful_throughput_rps: 0, p50_latency_ms: null, p95_latency_ms: null, p99_latency_ms: null, error_rate_percent: null });
    expect(run([[120, 170]]).metrics).toMatchObject({ p50_latency_ms: null, error_rate_percent: 100 });
  });
});

it('service duration follows ceil(d*c/q), minimum 1', () => {
  expect(serviceDurationUs(cpuSpec(250), 60)).toBe(240);
  expect(serviceDurationUs(cpuSpec(1000), 70)).toBe(70);
  expect(cpuSpec(2000).slots).toBe(2);
  expect(serviceDurationUs(cpuSpec(2000), 120)).toBe(120);
  expect(cpuSpec(1500).slots).toBe(2);
  expect(serviceDurationUs(cpuSpec(1500), 100)).toBe(134);
  expect(serviceDurationUs(cpuSpec(1001), 1)).toBe(2);
  expect(serviceDurationUs(cpuSpec(4000), 0.001)).toBe(1);
});
