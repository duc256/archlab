import { writeFileSync } from 'node:fs';
import { expect } from 'vitest';
import { exponentialFrom, GOLDEN, mix32, streamValue } from '../../src/domain/rng.ts';
import { makeWindow } from '../../src/engine/levelTracker.ts';
import { SlotResource, type SlotJob, type WaitNode } from '../../src/engine/resource.ts';
import { PRIORITY, Scheduler } from '../../src/engine/scheduler.ts';

/** Fixed by the specification before any run. */
export const SEEDS = [11, 23, 37, 51, 73] as const;
export const SERVICE_RATE = 100;
const WARMUP_US = 2_000_000_000;
const MEASURE_US = 10_000_000_000;
const MAX_ARRIVALS = 3_000_000;
const MAX_EVENTS = 8_000_000;

interface Customer extends SlotJob<Customer> {
  readonly arrivedUs: number;
  readonly serviceUs: number;
  waiting: WaitNode<Customer> | null;
}
type Event = { readonly kind: 'arrival' } | { readonly kind: 'departure'; readonly customer: Customer };

export interface Estimate {
  readonly seed: number;
  readonly W_seconds: number;
  readonly rho: number;
  readonly L: number;
  readonly customers: number;
  readonly events: number;
}

/** How many draws after stream `a` starts it would reach the start of stream `b`. */
function streamLag(a: number, b: number): number {
  let inverse = GOLDEN; // Newton iteration for GOLDEN^-1 mod 2^32
  for (let i = 0; i < 5; i += 1) inverse = Math.imul(inverse, 2 - Math.imul(GOLDEN, inverse));
  return Math.imul(b - a, inverse) >>> 0;
}

/** Open M/M/1 queue on the simulator's own scheduler, dispatch loop, heap and slot resource. */
export function runMM1(arrivalRate: number, seed: number): Estimate {
  const arrivalStream = mix32(seed ^ 0x61727269);
  const serviceStream = mix32(seed ^ 0x73657276);
  expect(streamLag(arrivalStream, serviceStream)).toBeGreaterThan(MAX_ARRIVALS);
  expect(streamLag(serviceStream, arrivalStream)).toBeGreaterThan(MAX_ARRIVALS);

  const endUs = WARMUP_US + MEASURE_US;
  const scheduler = new Scheduler<Event>({ maxEvents: MAX_EVENTS, maxPendingEvents: 1000 });
  const server = new SlotResource<Customer>('server', 1, makeWindow(WARMUP_US, endUs, 600), (customer) => {
    scheduler.schedule(scheduler.nowUs + customer.serviceUs, PRIORITY.transition, { kind: 'departure', customer });
  });
  let arrivals = 0;
  let cohort = 0;
  let cohortDone = 0;
  let sojournUs = 0;

  const scheduleArrival = (): void => {
    const gap = Math.max(1, Math.ceil(exponentialFrom(streamValue(arrivalStream, arrivals), 1e6 / arrivalRate)));
    if (scheduler.nowUs + gap < endUs) scheduler.schedule(scheduler.nowUs + gap, PRIORITY.start, { kind: 'arrival' });
  };
  scheduleArrival();
  scheduler.run(
    (event) => {
      const now = scheduler.nowUs;
      if (event.kind === 'arrival') {
        const serviceUs = Math.max(1, Math.ceil(exponentialFrom(streamValue(serviceStream, arrivals), 1e6 / SERVICE_RATE)));
        arrivals += 1;
        if (arrivals > MAX_ARRIVALS) throw new Error('arrival cap reached');
        if (now >= WARMUP_US) cohort += 1;
        server.acquire({ arrivedUs: now, serviceUs, deadlineUs: Infinity, waiting: null }, now);
        scheduleArrival();
        return;
      }
      if (event.customer.arrivedUs >= WARMUP_US) {
        cohortDone += 1;
        sojournUs += now - event.customer.arrivedUs;
      }
      server.release(now);
    },
    () => false,
    Infinity,
  );
  server.busy.advance(endUs);
  server.queue.advance(endUs);
  expect(cohortDone).toBe(cohort);
  expect([server.busyCount, server.queuedCount]).toEqual([0, 0]);
  return {
    seed,
    W_seconds: sojournUs / cohort / 1e6,
    rho: server.busy.areaUs / MEASURE_US,
    L: (server.busy.areaUs + server.queue.areaUs) / MEASURE_US,
    customers: cohort,
    events: scheduler.processed,
  };
}

/** Runs all seeds, reports every estimate, then applies the specified tolerances to the mean. */
export function verifyMM1(arrivalRate: number): void {
  const estimates = SEEDS.map((seed) => runMM1(arrivalRate, seed));
  const mean = (pick: (e: Estimate) => number): number =>
    estimates.reduce((sum, e) => sum + pick(e), 0) / estimates.length;
  const rho = arrivalRate / SERVICE_RATE;
  const expected = { W_seconds: 1 / (SERVICE_RATE - arrivalRate), rho, L: rho / (1 - rho) };
  const aggregate = { W_seconds: mean((e) => e.W_seconds), rho: mean((e) => e.rho), L: mean((e) => e.L) };
  const deviation = {
    W_relative_percent: 100 * (aggregate.W_seconds / expected.W_seconds - 1),
    rho_absolute: aggregate.rho - expected.rho,
    L_relative_percent: 100 * (aggregate.L / expected.L - 1),
  };
  const report = {
    arrival_rate: arrivalRate, service_rate: SERVICE_RATE,
    warmup_seconds: WARMUP_US / 1e6, measurement_seconds: MEASURE_US / 1e6,
    expected, aggregate, deviation, tolerances: { W_relative_percent: 5, rho_absolute: 0.02, L_relative_percent: 8 },
    estimates,
  };
  console.log(JSON.stringify(report, null, 1));
  const directory = process.env['ARCHLAB_EVIDENCE_DIR'];
  if (directory !== undefined) {
    writeFileSync(`${directory}/mm1-lambda-${arrivalRate}.json`, `${JSON.stringify(report, null, 2)}\n`);
  }
  expect(Math.abs(deviation.W_relative_percent)).toBeLessThanOrEqual(5);
  expect(Math.abs(deviation.rho_absolute)).toBeLessThanOrEqual(0.02);
  expect(Math.abs(deviation.L_relative_percent)).toBeLessThanOrEqual(8);
}
