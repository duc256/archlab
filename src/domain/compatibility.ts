import { differingPaths, jsonEqual } from './equality.ts';
import { KNOWN_RUNS } from '../edition/knownRuns.ts';
import { EVIDENCE_LABELS, evidenceRole, wasEvaluated, type EvidenceRole, type KnownRuns } from './evidenceRole.ts';
import {
  BALANCER_CPU_MILLICORES,
  BALANCER_MEMORY_MIB,
  REFERENCE_VERSION,
  type Experiment,
  type Metrics,
  type ModelProfile,
  type SharedResult,
} from './types.ts';
import { validateProfile } from './validate.ts';

export interface MetricDelta {
  readonly metric: keyof Metrics;
  readonly predicted: number | null;
  readonly reference: number | null;
  /** predicted - reference, when both are defined. */
  readonly absolute: number | null;
  /** 100 * absolute / reference, when the reference is defined and non-zero. */
  readonly relativePercent: number | null;
}

export type ComparisonKind =
  | 'uncalibrated_comparison'
  /** The measurement was used to calibrate the profile. */
  | 'in_sample_comparison'
  /** Measured in the calibration campaign, but not used in the fit. */
  | 'calibration_campaign_comparison'
  /** An evaluated profile against a held-out run. */
  | 'held_out_evaluation'
  /** Any other profile against a held-out run. */
  | 'observed_data_comparison'
  | 'accuracy_evaluation_candidate'
  | 'architecture_comparison';

export interface Comparison {
  readonly kind: ComparisonKind;
  readonly comparable: boolean;
  /** Reasons the comparison is withheld. Empty iff comparable. */
  readonly reasons: readonly string[];
  readonly warnings: readonly string[];
  /** Empty when the comparison is withheld. */
  readonly deltas: readonly MetricDelta[];
}

const METRIC_NAMES: readonly (keyof Metrics)[] = [
  'successful_throughput_rps',
  'p50_latency_ms',
  'p95_latency_ms',
  'p99_latency_ms',
  'error_rate_percent',
];

/** Deltas of `predicted` relative to `reference`. */
export function metricDeltas(predicted: Metrics, reference: Metrics): MetricDelta[] {
  return METRIC_NAMES.map((metric) => {
    const p = predicted[metric];
    const r = reference[metric];
    const absolute = p === null || r === null ? null : p - r;
    const relativePercent = absolute === null || r === null || r === 0 ? null : (100 * absolute) / r;
    return { metric, predicted: p, reference: r, absolute, relativePercent };
  });
}

/** Everything except the display name is an experimental input. */
function experimentDifferences(a: Experiment, b: Experiment): string[] {
  return differingPaths({ ...a, name: '' }, { ...b, name: '' });
}

interface ServiceLimit {
  readonly service: string;
  readonly cpu_millicores: number;
  readonly memory_mib: number;
}

function isServiceLimit(value: unknown): value is ServiceLimit {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['service'] === 'string' &&
    typeof v['cpu_millicores'] === 'number' &&
    typeof v['memory_mib'] === 'number'
  );
}

/** Problems with the service limits actually applied during a measurement. */
export function serviceLimitProblems(measured: SharedResult): string[] {
  const limits = measured.provenance.environment?.['service_limits'];
  if (!Array.isArray(limits) || !limits.every(isServiceLimit)) {
    return ['Actual service limits are missing or malformed in the measured report'];
  }
  const { application, database } = measured.experiment.architecture;
  const expected = new Map<string, readonly [number, number]>([
    ['balancer', [BALANCER_CPU_MILLICORES, BALANCER_MEMORY_MIB]],
    ['db', [database.cpu_millicores, database.memory_mib]],
  ]);
  for (let i = 1; i <= application.replicas; i += 1) {
    expected.set(`api-${i}`, [application.cpu_millicores, application.memory_mib]);
  }
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const limit of limits) {
    const want = expected.get(limit.service);
    if (want === undefined || seen.has(limit.service)) {
      problems.push(`Unexpected service limit entry "${limit.service}"`);
    } else if (limit.cpu_millicores !== want[0] || limit.memory_mib !== want[1]) {
      problems.push(
        `Service "${limit.service}" ran with ${limit.cpu_millicores}m/${limit.memory_mib} MiB, ` +
          `expected ${want[0]}m/${want[1]} MiB`,
      );
    }
    seen.add(limit.service);
  }
  for (const service of expected.keys()) {
    if (!seen.has(service)) problems.push(`No actual service limit recorded for "${service}"`);
  }
  return problems;
}

function reportProblems(label: string, report: SharedResult): string[] {
  const problems: string[] = [];
  if (report.status !== 'completed') problems.push(`${label} report is ${report.status}, not completed`);
  if (report.provenance.synthetic_fixture) {
    problems.push(`${label} report is a synthetic fixture and is never evidence`);
  }
  if (report.provenance.reference_version !== REFERENCE_VERSION) {
    problems.push(`${label} report uses unsupported reference version "${report.provenance.reference_version}"`);
  }
  return problems;
}

/**
 * How a measured report identifies the build that produced it. Development builds of InfraForge record a commit. Its
 * releases are built without Git history, so they record "unavailable" and a fingerprint of their source instead.
 */
export function buildIdentity(measured: SharedResult): { readonly kind: 'commit' | 'source'; readonly value: string } | null {
  const environment = measured.provenance.environment;
  const commit = environment?.['engine_commit'];
  if (typeof commit === 'string' && commit !== '' && commit !== 'unavailable') return { kind: 'commit', value: commit };
  const source = environment?.['engine_source'];
  return typeof source === 'string' && /^sha256:[0-9a-f]{64}$/.test(source) ? { kind: 'source', value: source } : null;
}

/** Warnings about how a measured report was produced. */
export function provenanceWarnings(measured: SharedResult): string[] {
  const warnings: string[] = [];
  const build = buildIdentity(measured);
  if (build === null) {
    warnings.push('The measured report records neither its build commit nor a valid source fingerprint.');
  } else if (build.kind === 'commit' && build.value.endsWith('-dirty')) {
    warnings.push(`Measured by an uncommitted ("dirty") build: ${build.value}.`);
  }
  if (measured.cleanup_status !== 'succeeded') {
    warnings.push(`Measured run cleanup status: ${measured.cleanup_status}.`);
  }
  warnings.push(...measured.warnings.map((w) => `Measured report warning: ${w}`));
  return warnings;
}

function finish(
  kind: ComparisonKind,
  predicted: SharedResult,
  reference: SharedResult,
  reasons: readonly string[],
  warnings: readonly string[],
): Comparison {
  const deltas =
    reasons.length === 0 && predicted.metrics !== null && reference.metrics !== null
      ? metricDeltas(predicted.metrics, reference.metrics)
      : [];
  return { kind, comparable: reasons.length === 0, reasons, warnings, deltas };
}

/** Compares validated reports. `reference` may be measured or another prediction. */
export function compareReports(predicted: SharedResult, reference: SharedResult, known: KnownRuns = KNOWN_RUNS): Comparison {
  const reasons = [...reportProblems('Predicted', predicted), ...reportProblems('Reference', reference)];
  if (predicted.result_type !== 'predicted') reasons.push('The first report is not a prediction');
  const profile = validateProfile(predicted.provenance.model_profile);
  if (!profile.ok) reasons.push('The prediction does not embed a valid ArchLab model profile');

  if (reference.result_type === 'predicted') {
    return comparePredictions(predicted, reference, reasons);
  }

  const differences = experimentDifferences(predicted.experiment, reference.experiment);
  if (differences.length > 0) reasons.push(`Experiments differ in: ${differences.join(', ')}`);
  reasons.push(...serviceLimitProblems(reference));

  const role = evidenceRole(reference, known);
  if (role === 'altered') reasons.push(EVIDENCE_LABELS.altered);
  const { kind, warnings } = standing(profile.ok ? profile.value : null, reference, role, known);
  return finish(kind, predicted, reference, reasons, [
    // They describe a matching pair, so they would be false for a refused one.
    ...(reasons.length === 0 ? warnings : []),
    'Modeled busy fractions are not measured CPU usage and are not compared.',
    ...provenanceWarnings(reference),
  ]);
}

const UNCALIBRATED = 'The model profile is illustrative and uncalibrated.';

/** What a comparison with this measurement can and cannot show. */
function standing(
  profile: ModelProfile | null,
  reference: SharedResult,
  role: EvidenceRole | null,
  known: KnownRuns,
): { readonly kind: ComparisonKind; readonly warnings: readonly string[] } {
  const calibrated = profile?.kind === 'calibrated';
  if (role === 'held_out' && profile !== null) {
    if (!wasEvaluated(profile, known)) {
      return {
        kind: 'observed_data_comparison',
        warnings: ['This measurement was already known when the held-out evaluation ended, so it is not held-out data for this profile. A new profile needs new measurements.'],
      };
    }
    return {
      kind: 'held_out_evaluation',
      warnings: [
        'The prediction for these inputs and this profile was frozen before this run was measured.',
        'The differences below are for this one run. The case study compares predictions with the median of five runs, so its errors differ.',
        'The finding applies to one computer and four configurations.',
        ...(calibrated ? [] : [UNCALIBRATED]),
      ],
    };
  }
  if (calibrated && profile.calibration_refs.includes(reference.result_id)) {
    return {
      kind: 'in_sample_comparison',
      warnings: ['This measurement was used to calibrate the profile. The differences show how well the profile fits its own data, not how accurate it is.'],
    };
  }
  const campaign = role === 'calibration_fit' || role === 'calibration_other';
  if (calibrated && campaign) {
    return {
      kind: 'calibration_campaign_comparison',
      warnings: ['This measurement comes from the calibration campaign. It was not held out, so the differences are not an accuracy evaluation.'],
    };
  }
  return calibrated
    ? {
        kind: 'accuracy_evaluation_candidate',
        warnings: ['ArchLab cannot verify that this measurement was held out from calibration; confirm that before quoting accuracy.'],
      }
    : { kind: 'uncalibrated_comparison', warnings: [`${UNCALIBRATED} These differences are not an accuracy evaluation.`] };
}

function comparePredictions(
  predicted: SharedResult,
  reference: SharedResult,
  reasons: string[],
): Comparison {
  const a = predicted.provenance.model_profile;
  const b = reference.provenance.model_profile;
  if (!jsonEqual(a, b)) {
    const sameId = a?.['profile_id'] === b?.['profile_id'];
    reasons.push(
      `Model profiles differ in: ${differingPaths(a, b).join(', ')}` +
        (sameId ? ' (even though they share a profile_id)' : ''),
    );
  }
  if (predicted.provenance.engine_version !== reference.provenance.engine_version) {
    reasons.push('Predictions come from different engine versions');
  }
  const warnings = ['Prediction-to-prediction comparison; it says nothing about real accuracy.'];
  const differences = experimentDifferences(predicted.experiment, reference.experiment);
  const inputs = differences.filter((p) => p.startsWith('workload') || p.startsWith('dataset'));
  if (inputs.length > 0) reasons.push(`Workload or dataset differs in: ${inputs.join(', ')}`);
  const changed = differences.filter((p) => !inputs.includes(p));
  if (changed.length > 0) warnings.push(`Compared configurations differ in: ${changed.join(', ')}.`);
  return finish('architecture_comparison', predicted, reference, reasons, warnings);
}
