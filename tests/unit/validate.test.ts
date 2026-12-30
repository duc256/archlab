import { describe, expect, it } from 'vitest';
import { generate } from '../../scripts/generate-validators.mjs';
import { hostPolicyWarnings } from '../../src/domain/hostPolicy.ts';
import { nearestRank } from '../../src/domain/metrics.ts';
import { parseExperiment, parseProfile, parseResult, validateExperiment, validateProfile, validateResult } from '../../src/domain/validate.ts';
import { loadExperiment, read } from './helpers.ts';

type Json = Record<string, unknown>;
const json = (path: string): Json => JSON.parse(read(path)) as Json;

/** Copy of `source` with the value at a dotted path replaced (undefined deletes it). */
function edit(source: Json, path: string, value: unknown): Json {
  const copy = structuredClone(source);
  const keys = path.split('.');
  const last = keys.pop() ?? '';
  let node = copy;
  for (const key of keys) node = node[key] as Json;
  if (value === undefined) Reflect.deleteProperty(node, last);
  else node[last] = value;
  return copy;
}

/** Dotted path of every property in a document. */
function paths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  return Object.entries(value).flatMap(([k, v]) => [prefix + k, ...paths(v, `${prefix}${k}.`)]);
}

const baseline = json('examples/baseline.json');
const profile = json('models/illustrative.json');
const measured = json('examples/import/synthetic-measured.json');

it('generated validators match the current schemas', () => {
  expect(read('src/domain/generated/validators.js')).toBe(generate());
});

describe('experiment', () => {
  it.each(['baseline', 'smoke', 'three-replicas', '10k-modeled-users', 'import/synthetic-experiment'])(
    'accepts examples/%s', (name) => { expect(parseExperiment(read(`examples/${name}.json`)).ok).toBe(true); });
  it.each([
    ['invalid-version', 'structure'], ['invalid-cache', 'structure'], ['invalid-pool-budget', 'semantics'],
  ])('rejects fixture %s at the %s stage', (name, stage) => {
    expect(parseExperiment(read(`contracts/fixtures/${name}.json`))).toMatchObject({ ok: false, stage });
  });
  it.each(paths(baseline))('has no default for %s', (path) => {
    expect(validateExperiment(edit(baseline, path, undefined)).ok).toBe(false);
  });
  it.each(['extra', 'architecture.extra', 'architecture.cache.ttl', 'workload.arrival_rate', '__proto__x'])(
    'rejects unknown field %s', (path) => { expect(validateExperiment(edit(baseline, path, 1)).ok).toBe(false); });
  it.each([
    ['workload.virtual_users', 1, 10_000], ['workload.think_time_ms', 0, 30_000],
    ['workload.request_timeout_ms', 100, 30_000], ['workload.warmup_seconds', 0, 60],
    ['workload.duration_seconds', 1, 120], ['workload.seed', 0, 4294967295],
    ['architecture.application.replicas', 1, 6], ['architecture.application.db_pool_size', 1, 50],
    ['architecture.application.cpu_millicores', 250, 4000], ['architecture.database.cpu_millicores', 250, 4000],
    ['dataset.product_count', 1, 100_000],
  ])('enforces bounds of %s', (path, min, max) => {
    expect(validateExperiment(edit(baseline, path, min)).ok).toBe(true);
    expect(validateExperiment(edit(baseline, path, max)).ok).toBe(true);
    for (const bad of [min - 1, max + 1, min + 0.5, String(min), null]) {
      expect(validateExperiment(edit(baseline, path, bad)).ok).toBe(false);
    }
  });
  it('allows a pool budget exactly at max_connections - 5', () => {
    const at = edit(edit(baseline, 'architecture.application.db_pool_size', 19), 'architecture.application.replicas', 5);
    expect(validateExperiment(at).ok).toBe(true);
    expect(validateExperiment(edit(at, 'architecture.database.max_connections', 99)).ok).toBe(false);
  });
  it('only advises about host limits', () => {
    expect(hostPolicyWarnings(loadExperiment('examples/baseline.json'))).toEqual([]);
    expect(hostPolicyWarnings(loadExperiment('examples/10k-modeled-users.json'))).toHaveLength(1);
    const big = parseExperiment(JSON.stringify(edit(edit(baseline, 'architecture.application.cpu_millicores', 4000), 'architecture.application.replicas', 6)));
    expect(big.ok && hostPolicyWarnings(big.value).join()).toMatch(/26250m/);
  });
});

describe('profile', () => {
  it('accepts the illustrative profile', () => { expect(parseProfile(read('models/illustrative.json')).ok).toBe(true); });
  it.each(paths(profile))('has no default for %s', (path) => {
    expect(validateProfile(edit(profile, path, undefined)).ok).toBe(false);
  });
  it('requires references for a calibrated profile', () => {
    const calibrated = edit(profile, 'kind', 'calibrated');
    expect(validateProfile(calibrated).ok).toBe(false);
    expect(validateProfile(edit(calibrated, 'calibration_refs', ['run-1'])).ok).toBe(true);
  });
});

describe('result', () => {
  it('accepts both synthetic reports', () => {
    expect(parseResult(read('contracts/fixtures/synthetic-result.json')).ok).toBe(true);
    expect(parseResult(read('examples/import/synthetic-measured.json')).ok).toBe(true);
  });
  it.each([
    ['observation_seconds', 19], ['counts.attempted', 19_001], ['counts.timeouts', 1],
    ['counts.window_successful_completions', 18_981], ['metrics.successful_throughput_rps', 950],
    ['metrics.error_rate_percent', null], ['metrics.error_rate_percent', 1], ['metrics.p50_latency_ms', null],
    ['metrics.p50_latency_ms', 5], ['metrics.p99_latency_ms', 2000], ['evaluation', 'fail'], ['cleanup_status', 'failed'],
    ['experiment.architecture.database.max_connections', 14],
  ])('rejects inconsistent %s = %s', (path, value) => {
    expect(validateResult(edit(measured, path, value))).toMatchObject({ ok: false, stage: 'semantics' });
  });
  it.each([
    ['result_type', 'predicted'], ['status', 'failed'], ['metrics', null], ['counts', null], ['evaluation', 'not_evaluated'],
    ['provenance.metric_policy', 'other'], ['provenance.environment', null], ['extra', 1],
  ])('rejects structurally wrong %s = %s', (path, value) => {
    expect(validateResult(edit(measured, path, value))).toMatchObject({ ok: false, stage: 'structure' });
  });
});

it('nearest rank is exact', () => {
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  expect(nearestRank([], 50)).toBeNull();
  expect([50, 95, 99].map((p) => nearestRank([7], p))).toEqual([7, 7, 7]);
  expect([50, 95, 99].map((p) => nearestRank(upTo(100), p))).toEqual([50, 95, 99]);
  expect([50, 95, 99].map((p) => nearestRank(upTo(20), p))).toEqual([10, 19, 20]);
});
