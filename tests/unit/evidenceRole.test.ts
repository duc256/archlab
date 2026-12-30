import { describe, expect, it } from 'vitest';
import { compareReports } from '../../src/domain/compatibility.ts';
import { evidenceRole, type KnownRuns } from '../../src/domain/evidenceRole.ts';
import { canonicalJson, fingerprint } from '../../src/domain/fingerprint.ts';
import { measuredResources } from '../../src/domain/measuredResources.ts';
import type { ModelProfile, SharedResult } from '../../src/domain/types.ts';
import { predict } from '../../src/engine/report.ts';
import { illustrative, loadExperiment, standInMeasurement } from './helpers.ts';

/** Every run, report and calibrated profile here is synthetic. */
const calibrated: ModelProfile = { ...illustrative(), profile_id: 'synthetic-calibrated', kind: 'calibrated', calibration_refs: ['synthetic-fit-run'] };
const fitRun = standInMeasurement({ result_id: 'synthetic-fit-run' });
const otherRun = standInMeasurement({ result_id: 'synthetic-campaign-run' });
const heldOut = standInMeasurement({ result_id: 'synthetic-held-out-run' });
const known: KnownRuns = {
  calibrationFit: [fingerprint(fitRun.result_id)],
  calibrationOther: [fingerprint(otherRun.result_id)],
  heldOut: new Map([[fingerprint(heldOut.result_id), fingerprint(canonicalJson(heldOut))]]),
  evaluatedProfiles: [illustrative(), calibrated].map((p) => fingerprint(canonicalJson(p))),
};
const against = (profile: ModelProfile, measured: SharedResult) => compareReports(predict('p', measured.experiment, profile).result, measured, known);

describe('evidence roles', () => {
  it('tells calibration runs, other campaign runs and unknown runs apart', () => {
    expect([fitRun, otherRun, heldOut, standInMeasurement()].map((r) => evidenceRole(r, known))).toEqual(['calibration_fit', 'calibration_other', 'held_out', null]);
    expect(against(calibrated, fitRun).kind).toBe('in_sample_comparison');
    expect(against(calibrated, otherRun).kind).toBe('calibration_campaign_comparison');
    expect(against(calibrated, standInMeasurement()).kind).toBe('accuracy_evaluation_candidate');
    for (const run of [fitRun, otherRun, standInMeasurement()]) expect(against(illustrative(), run).kind).toBe('uncalibrated_comparison');
  });

  it('calls a run held out only for the profiles that were evaluated, and only for one run', () => {
    for (const profile of [illustrative(), calibrated]) {
      const c = against(profile, heldOut);
      expect(c).toMatchObject({ kind: 'held_out_evaluation', comparable: true });
      expect(c.warnings.join()).toMatch(/frozen before.*this one run.*median of five runs/);
    }
    for (const profile of [{ ...calibrated, service_seed: 1 }, { ...illustrative(), service_seed: 1 }]) {
      const c = against(profile, heldOut);
      expect(c.kind).toBe('observed_data_comparison');
      expect(c.warnings[0]).toMatch(/needs new measurements/);
    }
  });

  it('withholds a held-out report whose contents changed', () => {
    const altered = { ...heldOut, warnings: ['x'] };
    expect(evidenceRole(altered, known)).toBe('altered');
    expect(against(calibrated, altered)).toMatchObject({ comparable: false, deltas: [] });
    expect(against(calibrated, altered).reasons.join()).toMatch(/contents were changed/);
  });

  it('gives no role to predictions', () => {
    expect(evidenceRole(predict(heldOut.result_id, heldOut.experiment, calibrated).result, known)).toBeNull();
  });

  it('refuses a measurement of a different experiment without claiming anything about it', () => {
    const c = compareReports(predict('p', loadExperiment('examples/three-replicas.json'), calibrated).result, heldOut, known);
    expect(c.comparable).toBe(false);
    expect(c.reasons.join()).toMatch(/application\.replicas/);
    expect(c.warnings.join()).not.toMatch(/frozen/);
  });

  it('ignores key order when it compares contents', () => {
    expect(canonicalJson({ b: [1, { d: null, c: 'x' }], a: true })).toBe(canonicalJson({ a: true, b: [1, { c: 'x', d: null }] }));
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });
});

describe('measured CPU readings', () => {
  it('reads InfraForge data and tolerates anything else', () => {
    expect(measuredResources(heldOut)).toEqual([
      { service: 'api-1', cpuQuotaPercent: 20, throttledPercent: 0 },
      { service: 'balancer', cpuQuotaPercent: 60, throttledPercent: 5 },
      { service: 'db', cpuQuotaPercent: 10, throttledPercent: 0 },
    ]);
    for (const observability of [undefined, 'x', {}, { version: 'infraforge-observability-v1', services: { db: null, api: { cpu: {} } } }]) {
      expect(measuredResources({ ...heldOut, components: { observability } })).toEqual([]);
    }
  });
});
