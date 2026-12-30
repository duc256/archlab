import { describe, expect, it } from 'vitest';
import { buildIdentity, compareReports, provenanceWarnings } from '../../src/domain/compatibility.ts';
import { predict } from '../../src/engine/report.ts';
import { illustrative, standInMeasurement } from './helpers.ts';

/** Synthetic: an invented digest in the invented sample report. */
const DIGEST = `sha256:${'0123456789abcdef'.repeat(4)}`;
function builtBy(environment: Readonly<Record<string, unknown>>) {
  const sample = standInMeasurement();
  const rest = Object.fromEntries(Object.entries(sample.provenance.environment ?? {}).filter(([key]) => key !== 'engine_commit'));
  return { ...sample, provenance: { ...sample.provenance, environment: { ...rest, ...environment } } };
}

describe('how a measured report identifies its build', () => {
  it.each([
    [{ engine_commit: 'synthetic-commit' }, { kind: 'commit', value: 'synthetic-commit' }, 0],
    [{ engine_commit: 'synthetic-commit-dirty' }, { kind: 'commit', value: 'synthetic-commit-dirty' }, 1],
    [{ engine_commit: 'synthetic-commit', engine_source: DIGEST }, { kind: 'commit', value: 'synthetic-commit' }, 0],
    [{ engine_commit: 'unavailable', engine_source: DIGEST }, { kind: 'source', value: DIGEST }, 0],
    [{ engine_source: DIGEST }, { kind: 'source', value: DIGEST }, 0],
    [{ engine_commit: 'unavailable' }, null, 1],
    [{ engine_commit: 'unavailable', engine_source: 'sha256:short' }, null, 1],
    [{ engine_commit: 7, engine_source: ['x'] }, null, 1],
    [{}, null, 1],
  ])('%j', (environment, identity, warnings) => {
    const report = builtBy(environment);
    expect(buildIdentity(report)).toEqual(identity);
    expect(provenanceWarnings(report)).toHaveLength(warnings);
    // It describes the measurement and never decides whether the numbers are comparable.
    expect(compareReports(predict('p', report.experiment, illustrative()).result, report).comparable).toBe(true);
  });
});
