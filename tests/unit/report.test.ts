import { describe, expect, it } from 'vitest';
import { compareReports } from '../../src/domain/compatibility.ts';
import type { ModelProfile, SharedResult } from '../../src/domain/types.ts';
import { parseResult, validateResult } from '../../src/domain/validate.ts';
import { assessBottleneck } from '../../src/engine/bottleneck.ts';
import { nonCompletedResult, predict, type ArchlabComponents } from '../../src/engine/report.ts';
import { illustrative, loadExperiment, read, standInMeasurement, unwrap } from './helpers.ts';

const paced = loadExperiment('examples/import/synthetic-experiment.json');
const measured = standInMeasurement();
const prediction = predict('p', paced, illustrative()).result;

const withEnvironment = (extra: object): SharedResult => ({
  ...measured, provenance: { ...measured.provenance, environment: { ...measured.provenance.environment, ...extra } } });

describe('predicted report', () => {
  it.each(['smoke', 'baseline', 'three-replicas', '10k-modeled-users'])('is contract-valid for %s', (name) => {
    const experiment = loadExperiment(`examples/${name}.json`);
    const { result } = predict('x', experiment, illustrative());
    expect(unwrap(validateResult(JSON.parse(JSON.stringify(result))))).toEqual(result);
    expect(result).toMatchObject({ status: 'completed', result_type: 'predicted', cleanup_status: 'not_required', experiment });
    expect(result.provenance).toMatchObject({ synthetic_fixture: false, environment: null, model_profile: illustrative() });
    expect(result.warnings[0]).toMatch(/uncalibrated/);
  });
  it('is identical with tracing on or off', () => {
    const smoke = loadExperiment('examples/smoke.json');
    expect(predict('x', smoke, illustrative(), { trace: true }).result).toEqual(predict('x', smoke, illustrative()).result);
  });
  it('fails explicitly at a limit, without partial numbers', () => {
    const { result, diagnostics } = predict('x', paced, illustrative(), { limits: { maxEvents: 1000 } });
    expect(result).toMatchObject({ status: 'failed', counts: null, metrics: null, evaluation: 'not_evaluated' });
    expect(result.warnings[0]).toMatch(/Reduce virtual_users/);
    expect(diagnostics).toBeNull();
    expect(validateResult(result).ok).toBe(true);
  });
  it('cancelled reports are contract-valid', () => {
    expect(validateResult(nonCompletedResult('x', paced, illustrative(), 'cancelled', 'why')).ok).toBe(true);
  });
  it('separates an SLO failure from an execution failure', () => {
    const strict = { ...paced, success_criteria: { ...paced.success_criteria, min_throughput_rps: 1e9 } };
    expect(predict('x', strict, illustrative()).result).toMatchObject({ status: 'completed', evaluation: 'fail' });
  });
  it('the 10k example collapses: egress queues behind 2.4s of ingress, past the 2s timeout', () => {
    const { result } = predict('x', loadExperiment('examples/10k-modeled-users.json'), illustrative());
    expect(result.counts).toEqual({ attempted: 10_000, successful: 0, failed: 10_000, timeouts: 10_000, window_successful_completions: 0 });
    expect(result.metrics).toMatchObject({ p95_latency_ms: null, error_rate_percent: 100 });
  });
});

describe('bottleneck heuristic', () => {
  const base = (prediction.components['archlab'] as ArchlabComponents).resources[0];
  if (base === undefined) throw new Error('no resources');
  const resource = (id: string, busy: number, queue: number) => ({ ...base, id, modeled_busy_fraction: busy, mean_queue_length: queue });
  it('needs both high busy fraction and a queue', () => {
    expect(assessBottleneck([resource('a', 0.99, 0), resource('b', 0.2, 0)]).explanation).toMatch(/workload/);
    expect(assessBottleneck([resource('a', 0.6, 5000)])).toMatchObject({ verdict: 'inconclusive', explanation: expect.stringMatching(/bursts/) as string });
    expect(assessBottleneck([resource('a', 0.99, 5), resource('b', 0.86, 5)])).toMatchObject({ verdict: 'candidate', candidates: ['a'] });
    expect(assessBottleneck([resource('a', 0.99, 5), resource('b', 0.97, 5)]).verdict).toBe('multiple_candidates');
  });
});

describe('comparison with a measurement', () => {
  it('accepts the matched sample as an uncalibrated comparison with provenance warnings', () => {
    const c = compareReports(prediction, measured);
    expect(c).toMatchObject({ kind: 'uncalibrated_comparison', comparable: true, reasons: [] });
    expect(c.warnings.join('\n')).toMatch(/not an accuracy evaluation/);
    expect(c.warnings.join('\n')).toMatch(/dirty/);
    const throughput = c.deltas.find((d) => d.metric === 'successful_throughput_rps');
    const predicted = prediction.metrics?.successful_throughput_rps ?? NaN;
    expect(throughput?.absolute).toBe(predicted - 949);
    expect(throughput?.relativePercent).toBeCloseTo((100 * (predicted - 949)) / 949, 10);
    // Measured error rate is zero: absolute difference only.
    expect(c.deltas.find((d) => d.metric === 'error_rate_percent')).toMatchObject({ absolute: 0, relativePercent: null });
  });
  it('ignores the display name but nothing else', () => {
    const renamed = { ...prediction, experiment: { ...paced, name: 'other' } };
    expect(compareReports(renamed, measured).comparable).toBe(true);
    const slower = { ...prediction, experiment: { ...paced, workload: { ...paced.workload, think_time_ms: 101 } } };
    const c = compareReports(slower, measured);
    expect(c).toMatchObject({ comparable: false, deltas: [] });
    expect(c.reasons.join()).toMatch(/workload\.think_time_ms/);
    const criteria = { ...prediction, experiment: { ...paced, success_criteria: { ...paced.success_criteria, min_throughput_rps: 1 } } };
    expect(compareReports(criteria, measured).comparable).toBe(false);
  });
  it('withholds on missing, wrong or incomplete service limits', () => {
    const limits = measured.provenance.environment?.['service_limits'] as { service: string; cpu_millicores: number }[];
    const cases: [unknown, RegExp][] = [
      [undefined, /missing/], [[], /No actual service limit/], ['x', /malformed/],
      [limits.map((l) => (l.service === 'balancer' ? { ...l, cpu_millicores: 500 } : l)), /balancer.*500m/],
      [[...limits, { service: 'api-2', cpu_millicores: 1000, memory_mib: 512 }], /Unexpected.*api-2/],
      [[...limits, limits[0]], /Unexpected/],
    ];
    for (const [service_limits, message] of cases) {
      const c = compareReports(prediction, withEnvironment({ service_limits }));
      expect(c.comparable).toBe(false);
      expect(c.reasons.join()).toMatch(message);
    }
  });
  it('never treats the synthetic fixture or unfinished runs as evidence', () => {
    const fixture = unwrap(parseResult(read('contracts/fixtures/synthetic-result.json')));
    const smoke = predict('x', loadExperiment('examples/smoke.json'), illustrative()).result;
    expect(compareReports(smoke, fixture).reasons.join()).toMatch(/synthetic/);
    const failed = nonCompletedResult('x', paced, illustrative(), 'failed', 'why');
    expect(compareReports(failed, measured)).toMatchObject({ comparable: false, deltas: [] });
  });
  it('labels a calibrated profile only as a candidate evaluation', () => {
    const calibrated: ModelProfile = { ...illustrative(), kind: 'calibrated', calibration_refs: ['r'] };
    const c = compareReports(predict('x', paced, calibrated).result, measured);
    expect(c.kind).toBe('accuracy_evaluation_candidate');
    expect(c.warnings.join()).toMatch(/held out/);
  });
});

describe('comparison of predictions', () => {
  it('compares architectures under one model', () => {
    const base = predict('a', loadExperiment('examples/baseline.json'), illustrative()).result;
    const three = predict('b', loadExperiment('examples/three-replicas.json'), illustrative()).result;
    const c = compareReports(three, base);
    expect(c).toMatchObject({ kind: 'architecture_comparison', comparable: true });
    expect(c.warnings.join()).toMatch(/architecture\.application\.replicas/);
  });
  it('compares full profile content, not just its ID', () => {
    const other = predict('b', paced, { ...illustrative(), service_seed: 1 }).result;
    expect(compareReports(prediction, other).reasons.join()).toMatch(/service_seed.*share a profile_id/);
  });
  it('requires the same workload', () => {
    const other = predict('b', loadExperiment('examples/smoke.json'), illustrative()).result;
    expect(compareReports(prediction, other).comparable).toBe(false);
  });
});
