import { describe, expect, it } from 'vitest';
import { productIdFrom, productStreamState, streamValue } from '../../src/domain/rng.ts';
import { cpuSpec, type ModelPlan } from '../../src/engine/plan.ts';
import { InvariantError, SimulationLimitError } from '../../src/engine/errors.ts';
import { Simulation, type SimulationOptions, type TerminalRecord } from '../../src/engine/simulation.ts';
import { TraceRecorder, type TraceEvent } from '../../src/engine/trace.ts';
import { plan, testRandom } from './helpers.ts';

const FULL_TRACE = { trace: true, limits: { maxTraceEvents: 50_000_000 } } as const;

function run(p: ModelPlan, options: SimulationOptions = {}) {
  const terminals: TerminalRecord[] = [];
  const simulation = new Simulation(p, { ...options, onTerminal: (r) => terminals.push(r) });
  while (!simulation.advance(1000));
  return { output: simulation.finish(), terminals };
}

/**
 * Rebuilds every resource from the trace alone and checks the engine's own bookkeeping:
 * capacity, FIFO order, exact busy and queue areas, and full release at the end.
 */
function auditTrace(p: ModelPlan, trace: readonly TraceEvent[], output: ReturnType<typeof run>['output']) {
  const w0 = p.warmupUs;
  const w1 = p.warmupUs + p.measureUs;
  const slots = new Map(output.resources.map((r) => [r.id, r.slots]));
  const state = new Map([...slots.keys()].map((id) => [id, { busy: new Set<number>(), queue: [] as number[], last: 0, busyArea: 0, queueArea: 0 }]));
  const get = (id: string | null) => {
    const s = state.get(id ?? '');
    if (s === undefined) throw new Error(`unknown resource ${id ?? 'null'}`);
    return s;
  };
  const integrate = (to: number) => {
    for (const s of state.values()) {
      const dt = Math.max(0, Math.min(to, w1) - Math.max(s.last, w0));
      s.busyArea += dt * s.busy.size;
      s.queueArea += dt * s.queue.length;
      s.last = to;
    }
  };
  // Plain checks: this loop runs millions of times and expect() is slow.
  const check = (ok: boolean): void => { if (!ok) throw new Error(`audit failed at ${JSON.stringify(current)}`); };
  let current: TraceEvent | undefined;
  const ended = new Set<number>();
  const deadlines = new Map<number, number>();
  const stagesTimedOut = new Set<string>();
  let previous = 0;
  for (const e of trace) {
    current = e;
    check(e.time_us >= previous);
    if (e.time_us !== previous) integrate(e.time_us);
    previous = e.time_us;
    check(!ended.has(e.request_id));
    switch (e.type) {
      case 'start': deadlines.set(e.request_id, e.time_us + p.timeoutUs); break;
      case 'queued': get(e.resource).queue.push(e.request_id); break;
      case 'granted': {
        const s = get(e.resource);
        // Waiters expiring at this very instant may be skipped; nobody else may be overtaken.
        const ahead = s.queue.includes(e.request_id) ? s.queue.slice(0, s.queue.indexOf(e.request_id)) : s.queue;
        for (const id of ahead) check(deadlines.get(id) === e.time_us);
        s.queue = s.queue.filter((id) => id !== e.request_id);
        s.busy.add(e.request_id);
        check(s.busy.size <= (slots.get(e.resource ?? '') ?? 0));
        break;
      }
      case 'service_end':
      case 'pool_released': check(get(e.resource).busy.delete(e.request_id)); break;
      case 'timeout':
        check(e.time_us === deadlines.get(e.request_id));
        for (const [id, s] of state) {
          if (s.busy.delete(e.request_id)) stagesTimedOut.add(`${id.replace(/\d+/, 'N')}:holding`);
          if (s.queue.includes(e.request_id)) {
            stagesTimedOut.add(`${id.replace(/\d+/, 'N')}:queued`);
            s.queue = s.queue.filter((q) => q !== e.request_id);
          }
        }
        ended.add(e.request_id);
        break;
      case 'success':
        check(e.time_us < (deadlines.get(e.request_id) ?? 0));
        ended.add(e.request_id);
        break;
      default: break;
    }
  }
  integrate(Math.max(previous, w1));
  expect(ended.size).toBe(output.totals.attempts);
  for (const r of output.resources) {
    const s = get(r.id);
    expect([s.busy.size, s.queue.length]).toEqual([0, 0]);
    expect(r.modeled_busy_fraction).toBeCloseTo(s.busyArea / (r.slots * p.measureUs), 12);
    expect(r.mean_queue_length).toBeCloseTo(s.queueArea / p.measureUs, 9);
  }
  return stagesTimedOut;
}

describe('single user', () => {
  it('takes exactly 1640us per request with no queueing', () => {
    const { output, terminals } = run(plan());
    expect(60 * 4 + 70 + 120 + 50 + 40 * 4 + 2 * 300 + 4 * 100).toBe(1640);
    expect(new Set(terminals.map((t) => t.endUs - t.startUs))).toEqual(new Set([1640]));
    expect(output.counts.attempted).toBe(Math.ceil(1_000_000 / 1640));
    expect(output.metrics).toMatchObject({ p50_latency_ms: 1.64, p95_latency_ms: 1.64, p99_latency_ms: 1.64 });
    expect(output.resources.every((r) => r.mean_queue_length === 0 && r.peak_queue_length === 0)).toBe(true);
  });
  it('follows the specified route in order', () => {
    const { output } = run(plan({ measureUs: 1 }), FULL_TRACE);
    expect(output.trace.map((e) => [e.time_us, e.type, e.resource])).toEqual([
      [0, 'start', null],
      [300, 'arrive', 'balancer'], [300, 'granted', 'balancer'], [540, 'service_end', 'balancer'], [540, 'routed', 'api-1'],
      [640, 'arrive', 'api-1'], [640, 'granted', 'api-1'], [710, 'service_end', 'api-1'],
      [710, 'arrive', 'api-1.pool'], [710, 'granted', 'api-1.pool'],
      [810, 'arrive', 'db'], [810, 'granted', 'db'], [930, 'service_end', 'db'],
      [1030, 'pool_released', 'api-1.pool'],
      [1030, 'arrive', 'api-1'], [1030, 'granted', 'api-1'], [1080, 'service_end', 'api-1'],
      [1180, 'arrive', 'balancer'], [1180, 'granted', 'balancer'], [1340, 'service_end', 'balancer'],
      [1640, 'success', null],
    ]);
  });
  it('can be cancelled at every microsecond of the route and recovers', () => {
    const held = new Set<string>();
    for (let timeoutUs = 1; timeoutUs <= 1641; timeoutUs += 1) {
      const p = plan({ timeoutUs, measureUs: 2 * timeoutUs + 1, thinkUs: 1 });
      const { output, terminals } = run(p, FULL_TRACE);
      const expected = timeoutUs <= 1640 ? 'timeout' : 'success';
      if (terminals.length < 2 || terminals.some((t) => t.outcome !== expected)) throw new Error(`timeout ${timeoutUs}`);
      for (const s of auditTrace(p, output.trace, output)) held.add(s);
    }
    expect([...held].sort()).toEqual(['api-N.pool:holding', 'api-N:holding', 'balancer:holding', 'db:holding']);
  });
});

describe('contention', () => {
  it('starts simultaneous users in index order and serves them FIFO', () => {
    const { terminals } = run(plan({ users: 5, measureUs: 1 }));
    expect(terminals.map((t) => t.user)).toEqual([0, 1, 2, 3, 4]);
    // User 0's egress visit (t=1180) queues behind ingress visits that end at 1500.
    expect(terminals[0]?.endUs).toBe(1500 + 160 + 300);
  });
  it('round robin counts completed ingress visits evenly', () => {
    const { output, terminals } = run(plan({ users: 7, replicas: 3, measureUs: 200_000 }));
    const [a = 0, b = 0, c = 0] = output.routedTotal;
    expect(a + b + c).toBe(output.totals.attempts);
    expect(Math.max(a, b, c) - Math.min(a, b, c)).toBeLessThanOrEqual(1);
    expect(terminals.slice(0, 3).map((t) => t.replica)).toEqual([0, 1, 2]);
  });
  it('a cancelled ingress visit does not advance the round robin pointer', () => {
    // Ingress ends at 540, 780, 1020...; with a 600us timeout only user 0 is ever routed per wave.
    const { output } = run(plan({ users: 4, replicas: 2, timeoutUs: 600, thinkUs: 10_000, measureUs: 10_700 }));
    expect(output.totals.attempts).toBe(8);
    expect(output.routedTotal).toEqual([1, 1]);
  });
  it('audits randomized systems and cancels in every queued and held state', () => {
    const random = testRandom(7);
    const seen = new Set<string>();
    for (let i = 0; i < 150; i += 1) {
      const demand = () => ({ distribution: random(2) === 0 ? 'fixed' : 'exponential', mean_cpu_us: 1 + random(400) }) as const;
      const p = plan({
        users: 1 + random(40), thinkUs: random(3) * random(3000), timeoutUs: 500 + random(12_000),
        warmupUs: random(2) * random(20_000), measureUs: 1 + random(60_000),
        stages: [demand(), demand(), demand(), demand(), demand()],
        hostLinkUs: random(3) * 100, internalLinkUs: random(3) * 50,
        replicas: 1 + random(4), poolSize: 1 + random(4),
        balancer: cpuSpec(250 + random(3000)), api: cpuSpec(250 + random(2000)), database: cpuSpec(250 + random(1500)),
        serviceSeed: i,
      });
      const { output, terminals } = run(p, FULL_TRACE);
      expect(output.traceSummary).toMatchObject({ sample_every: 1, dropped_events: 0 });
      for (const s of auditTrace(p, output.trace, output)) seen.add(s);

      const lastEnd = new Map<number, number>();
      for (const t of terminals) {
        expect(t.startUs).toBeGreaterThanOrEqual((lastEnd.get(t.user) ?? -p.thinkUs) + p.thinkUs);
        expect(t.startUs).toBeLessThan(p.warmupUs + p.measureUs);
        expect(t.endUs - t.startUs).toBeLessThanOrEqual(p.timeoutUs);
        lastEnd.set(t.user, t.endUs);
      }
      const cohort = terminals.filter((t) => t.startUs >= p.warmupUs);
      expect(output.counts.attempted).toBe(cohort.length);
      expect(output.counts.successful).toBe(cohort.filter((t) => t.outcome === 'success').length);
      expect(output.counts.window_successful_completions).toBe(
        terminals.filter((t) => t.outcome === 'success' && t.endUs >= p.warmupUs && t.endUs < p.warmupUs + p.measureUs).length);
    }
    expect([...seen].sort()).toEqual([
      'api-N.pool:holding', 'api-N.pool:queued', 'api-N:holding', 'api-N:queued',
      'balancer:holding', 'balancer:queued', 'db:holding', 'db:queued']);
  });
});

describe('determinism and streams', () => {
  const busy = plan({
    users: 50, thinkUs: 500, timeoutUs: 9000, measureUs: 300_000, replicas: 2, poolSize: 2,
    stages: [60, 70, 120, 50, 40].map((mean_cpu_us) => ({ distribution: 'exponential', mean_cpu_us })),
  });
  it('repeats exactly, and tracing changes nothing but the trace', () => {
    const a = run(busy, FULL_TRACE);
    const b = run(busy, FULL_TRACE);
    expect(b).toEqual(a);
    const { trace, traceSummary, ...untraced } = run(busy).output;
    expect(a.output).toMatchObject(untraced);
    expect(a.output.trace.length).toBeGreaterThan(1000);
    expect([trace, traceSummary.enabled]).toEqual([[], false]);
  });
  it('is unaffected by chunk size', () => {
    const simulation = new Simulation(busy);
    while (!simulation.advance(1));
    expect(simulation.finish()).toEqual(run(busy).output);
  });
  it('draws each product from the shared per-user stream, whatever the service seed', () => {
    for (const serviceSeed of [1, 2]) {
      for (const t of run({ ...busy, serviceSeed }).terminals) {
        expect(t.productId).toBe(productIdFrom(streamValue(productStreamState(42, t.user), t.attempt), 10_000));
      }
    }
  });
  it('the service seed changes exponential results', () => {
    expect(run({ ...busy, serviceSeed: 1 }).output.metrics).not.toEqual(run({ ...busy, serviceSeed: 2 }).output.metrics);
  });
});

describe('limits', () => {
  const heavy = plan({ users: 100, measureUs: 1_000_000 });
  it.each([
    ['request_attempts', { maxAttempts: 500 }], ['processed_events', { maxEvents: 5000 }], ['pending_events', { maxPendingEvents: 90 }],
  ])('aborts on %s', (limit, limits) => {
    expect(() => run(heavy, { limits })).toThrow(expect.objectContaining({ name: SimulationLimitError.name, limit }) as Error);
  });
  it('bounds and reports the trace', () => {
    const { output } = run(heavy, { trace: true, limits: { maxTraceEvents: 100 } });
    expect(output.trace.length).toBeLessThanOrEqual(100);
    expect(output.traceSummary.sample_every).toBeGreaterThan(1);
    const recorder = new TraceRecorder(true, 1, 2);
    expect(recorder.sample(0)).toBe(true);
    for (let i = 0; i < 5; i += 1) recorder.record(i, 0, 0, 'arrive', 'db');
    expect(recorder.summary()).toMatchObject({ retained_events: 2, dropped_events: 3, truncated: true });
  });
  it('bounds time-series bins', () => {
    const { output } = run(plan({ thinkUs: 1_000_000, warmupUs: 60_000_000, measureUs: 120_000_000 }));
    expect(output.series.every((s) => s.mean_busy_slots.length === 600)).toBe(true);
    expect(output.binWidthUs).toBe(300_000);
  });
  it('refuses to finish early', () => {
    expect(() => new Simulation(heavy).finish()).toThrow(InvariantError);
  });
});
