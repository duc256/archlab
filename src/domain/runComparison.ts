import { metricDeltas, type MetricDelta } from './compatibility.ts';
import { differingPaths } from './equality.ts';
import type { SharedResult } from './types.ts';

export type DifferenceGroup = 'architecture' | 'workload' | 'dataset' | 'requirements' | 'model';

export interface Difference {
  readonly group: DifferenceGroup;
  readonly path: string;
  readonly a: unknown;
  readonly b: unknown;
}

/** Side-by-side comparison of two predictions. Never an accuracy statement. */
export interface RunComparison {
  readonly differences: readonly Difference[];
  /** True when the architecture is the only simulated input that changed. */
  readonly architectureOnly: boolean;
  /** Why the change in metrics cannot be read as an effect of the architecture alone. */
  readonly limits: readonly string[];
  /** B relative to A. Empty when either run has no metrics or the engines differ. */
  readonly deltas: readonly MetricDelta[];
}

/** Exported for InfraForge, but the v1 model ignores them. */
const NOT_MODELED = new Set([
  'architecture.application.memory_mib',
  'architecture.database.memory_mib',
  'architecture.database.max_connections',
  'dataset.product_count',
  'dataset.seed',
]);

export const isModeled = (path: string): boolean => !NOT_MODELED.has(path);

function valueAt(root: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((node, key) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined), root);
}

export function compareRuns(a: SharedResult, b: SharedResult): RunComparison {
  const collect = (group: DifferenceGroup, left: unknown, right: unknown, prefix: string): Difference[] =>
    differingPaths(left, right).map((path) => ({
      group,
      path: `${prefix}.${path}`,
      a: valueAt(left, path),
      b: valueAt(right, path),
    }));
  const x = a.experiment;
  const y = b.experiment;
  const differences = [
    ...collect('architecture', x.architecture, y.architecture, 'architecture'),
    ...collect('workload', x.workload, y.workload, 'workload'),
    ...collect('dataset', x.dataset, y.dataset, 'dataset'),
    ...collect('requirements', x.success_criteria, y.success_criteria, 'success_criteria'),
    ...collect('model', a.provenance.model_profile, b.provenance.model_profile, 'model_profile'),
  ];

  const has = (group: DifferenceGroup): boolean => differences.some((d) => d.group === group);
  const limits: string[] = [];
  if (has('model')) {
    limits.push('The model profiles differ, so part of the change comes from different assumptions.');
  }
  if (has('workload')) {
    limits.push('The workloads differ, so the change is not due to the architecture alone.');
  }
  if (has('requirements')) {
    limits.push('The requirements differ, so "met" and "not met" do not mean the same thing for both runs.');
  }
  const unmodeled = differences.filter((d) => !isModeled(d.path));
  if (unmodeled.length > 0) {
    limits.push(`The model ignores these differences: ${unmodeled.map((d) => d.path).join(', ')}.`);
  }
  const sameEngine =
    a.provenance.engine_version === b.provenance.engine_version &&
    a.provenance.reference_version === b.provenance.reference_version;
  if (!sameEngine) limits.push('The runs come from different engine versions, so their metrics are not compared.');

  return {
    differences,
    architectureOnly:
      sameEngine && !has('model') && !has('workload') &&
      differences.some((d) => d.group === 'architecture' && isModeled(d.path)),
    limits,
    deltas: sameEngine && a.metrics !== null && b.metrics !== null ? metricDeltas(b.metrics, a.metrics) : [],
  };
}
