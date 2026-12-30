import { readFileSync } from 'node:fs';
import { parseExperiment, parseProfile, parseResult, type Validation } from '../../src/domain/validate.ts';
import type { Experiment, ModelProfile, SharedResult, StageDemand } from '../../src/domain/types.ts';
import { cpuSpec, type ModelPlan } from '../../src/engine/plan.ts';

export const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

export function unwrap<T>(parsed: Validation<T>): T {
  if (!parsed.ok) throw new Error(`${parsed.stage}: ${parsed.errors.join('; ')}`);
  return parsed.value;
}

export const loadExperiment = (path: string): Experiment => unwrap(parseExperiment(read(path)));
export const illustrative = (): ModelProfile => unwrap(parseProfile(read('models/illustrative.json')));

/**
 * The synthetic sample report with its fixture flag cleared, in memory only. ArchLab refuses to compare a report that says it
 * is synthetic, so this is how the tests reach the code for real measurements. Every number in it is invented.
 */
export function standInMeasurement(changes: Partial<SharedResult> = {}): SharedResult {
  const sample = unwrap(parseResult(read('examples/import/synthetic-measured.json')));
  if (!sample.provenance.synthetic_fixture) throw new Error('the sample must be labeled synthetic');
  return { ...sample, warnings: [], provenance: { ...sample.provenance, synthetic_fixture: false }, ...changes };
}

const fixed = (mean_cpu_us: number): StageDemand => ({ distribution: 'fixed', mean_cpu_us });

/** One user, default profile demands, 1000m API and 2000m DB, but free timing in microseconds. */
export function plan(overrides: Partial<ModelPlan> = {}): ModelPlan {
  return {
    users: 1,
    thinkUs: 0,
    timeoutUs: 1_000_000,
    warmupUs: 0,
    measureUs: 1_000_000,
    productCount: 10_000,
    productSeed: 42,
    serviceSeed: 314_159,
    stages: [fixed(60), fixed(70), fixed(120), fixed(50), fixed(40)],
    hostLinkUs: 300,
    internalLinkUs: 100,
    replicas: 1,
    poolSize: 10,
    balancer: cpuSpec(250),
    api: cpuSpec(1000),
    database: cpuSpec(2000),
    ...overrides,
  };
}

/** Small deterministic generator for choosing test inputs (not an engine stream). */
export function testRandom(seed: number): (max: number) => number {
  let state = seed;
  return (max) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return Math.floor((state / 4294967296) * max);
  };
}
