import { evaluateCriteria } from '../domain/metrics.ts';
import {
  METRIC_POLICY,
  REFERENCE_VERSION,
  type Experiment,
  type JsonObject,
  type ModelProfile,
  type SharedResult,
} from '../domain/types.ts';
import { assessBottleneck, type BottleneckAssessment } from './bottleneck.ts';
import { SimulationLimitError } from './errors.ts';
import { compilePlan } from './plan.ts';
import {
  Simulation,
  type OutcomeSeries,
  type Progress,
  type ResourceReport,
  type ResourceSeries,
  type SimulationOptions,
  type SimulationOutput,
} from './simulation.ts';
import type { TraceEvent, TraceSummary } from './trace.ts';

export const ENGINE_VERSION = 'archlab-0.1.0';

/** ArchLab's entry in the shared report's optional `components` namespace. */
export interface ArchlabComponents {
  readonly version: 'archlab-components-v1';
  readonly resources: readonly ResourceReport[];
  readonly bottleneck: BottleneckAssessment;
  readonly stage_completions_in_window: Readonly<Record<string, number>>;
  readonly routed_in_window: readonly number[];
  readonly routed_total: readonly number[];
  readonly run: {
    readonly attempts: number;
    readonly successes: number;
    readonly timeouts: number;
    readonly events: number;
    readonly peak_pending_events: number;
    readonly peak_active_requests: number;
    readonly virtual_end_us: number;
  };
  readonly definitions: readonly string[];
}

/** Kept out of the shared result, so tracing cannot change it. */
export interface Diagnostics {
  readonly trace_summary: TraceSummary;
  readonly trace: readonly TraceEvent[];
  readonly bin_width_us: number;
  readonly bin_note: string;
  readonly series: readonly ResourceSeries[];
  readonly outcomes: OutcomeSeries;
}

export interface PredictionRun {
  readonly result: SharedResult;
  readonly diagnostics: Diagnostics | null;
}

const DEFINITIONS: readonly string[] = [
  'modeled_busy_fraction: busy slot time / (slots * duration) inside the measurement window. It is not measured CPU usage.',
  'Waits: visits that arrived at the resource inside the window and got a slot, including zero waits and grants during drain. abandoned_waits timed out while queued.',
  'peak_queue_length: highest instantaneous queue length inside the window.',
  'stage_completions_in_window and routed_in_window count events inside the window; routed_total and run cover warmup and drain too.',
];

function assumptionWarnings(profile: ModelProfile): string[] {
  const calibration =
    profile.kind === 'illustrative'
      ? `Illustrative, uncalibrated model profile "${profile.profile_id}": these numbers are not an estimate of real performance.`
      : `Model profile "${profile.profile_id}" claims calibration; ArchLab has not verified it.`;
  return [
    calibration,
    'Requests, not hardware, are modeled: memory, dataset-dependent cost, CFS throttling, TCP and garbage collection have no effect.',
    'A timeout releases modeled resources immediately; real servers may keep working after the client gives up.',
  ];
}

function baseReport(resultId: string, experiment: Experiment, profile: ModelProfile) {
  return {
    schema_version: '1.0',
    result_id: resultId,
    result_type: 'predicted',
    experiment,
    provenance: {
      engine_version: ENGINE_VERSION,
      reference_version: REFERENCE_VERSION,
      metric_policy: METRIC_POLICY,
      synthetic_fixture: false,
      environment: null,
      model_profile: profile as unknown as JsonObject,
    },
    cleanup_status: 'not_required',
  } as const;
}

/** A failed or cancelled run: no counts, no metrics, no partial prediction. */
export function nonCompletedResult(
  resultId: string,
  experiment: Experiment,
  profile: ModelProfile,
  status: 'failed' | 'cancelled',
  reason: string,
): SharedResult {
  return {
    ...baseReport(resultId, experiment, profile),
    status,
    observation_seconds: 0,
    counts: null,
    metrics: null,
    evaluation: 'not_evaluated',
    warnings: [reason, ...assumptionWarnings(profile)],
    components: {},
  };
}

function completedResult(
  resultId: string,
  experiment: Experiment,
  profile: ModelProfile,
  output: SimulationOutput,
): SharedResult {
  const archlab: ArchlabComponents = {
    version: 'archlab-components-v1',
    resources: output.resources,
    bottleneck: assessBottleneck(output.resources),
    stage_completions_in_window: output.stageCompletionsInWindow,
    routed_in_window: output.routedInWindow,
    routed_total: output.routedTotal,
    run: {
      attempts: output.totals.attempts,
      successes: output.totals.successes,
      timeouts: output.totals.timeouts,
      events: output.totals.events,
      peak_pending_events: output.totals.peakPendingEvents,
      peak_active_requests: output.totals.peakActiveRequests,
      virtual_end_us: output.totals.endUs,
    },
    definitions: DEFINITIONS,
  };
  return {
    ...baseReport(resultId, experiment, profile),
    status: 'completed',
    observation_seconds: experiment.workload.duration_seconds,
    counts: output.counts,
    metrics: output.metrics,
    evaluation: evaluateCriteria(output.metrics, experiment.success_criteria),
    warnings: assumptionWarnings(profile),
    components: { archlab },
  };
}

export interface PredictOptions extends SimulationOptions {
  /** Events per chunk between progress callbacks. */
  readonly chunkEvents?: number;
  readonly onProgress?: (progress: Progress) => void;
}

/**
 * Runs a validated experiment to completion. Reaching a safety limit yields a failed report;
 * an InvariantError is an engine bug and propagates.
 */
export function predict(
  resultId: string,
  experiment: Experiment,
  profile: ModelProfile,
  options: PredictOptions = {},
): PredictionRun {
  const chunk = options.chunkEvents ?? 20_000;
  try {
    const simulation = new Simulation(compilePlan(experiment, profile), options);
    while (!simulation.advance(chunk)) options.onProgress?.(simulation.progress());
    const output = simulation.finish();
    return {
      result: completedResult(resultId, experiment, profile, output),
      diagnostics: {
        trace_summary: output.traceSummary,
        trace: output.trace,
        bin_width_us: output.binWidthUs,
        bin_note:
          'Bins cover [0, warmup + duration) of virtual time. Each value is the exact time-weighted mean over its bin; the last bin may be shorter.',
        series: output.series,
        outcomes: output.outcomes,
      },
    };
  } catch (error) {
    if (!(error instanceof SimulationLimitError)) throw error;
    const reason = `Simulation stopped at a safety limit (${error.limit}). ${error.message}`;
    return {
      result: nonCompletedResult(resultId, experiment, profile, 'failed', reason),
      diagnostics: null,
    };
  }
}
