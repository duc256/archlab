import {
  experimentSchema,
  profileSchema,
  resultSchema,
  type SchemaValidator,
} from './generated/validators.js';
import { errorRatePercent, evaluateCriteria } from './metrics.ts';
import { parseStrictJson, StrictJsonError } from './strictJson.ts';
import {
  RESERVED_DB_CONNECTIONS,
  type Experiment,
  type ModelProfile,
  type SharedResult,
} from './types.ts';

export type Validation<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly stage: 'syntax' | 'structure' | 'semantics'; readonly errors: readonly string[] };

function checkStructure(validator: SchemaValidator, value: unknown): string[] {
  if (validator(value)) return [];
  return (validator.errors ?? []).map((e) => {
    const extra = e.params['additionalProperty'];
    const detail = typeof extra === 'string' ? ` (${JSON.stringify(extra)})` : '';
    return `${e.instancePath || '(root)'} ${e.message ?? e.keyword}${detail}`;
  });
}

function validateWith<T>(
  validator: SchemaValidator,
  semantics: (value: T) => string[],
  value: unknown,
): Validation<T> {
  const structural = checkStructure(validator, value);
  if (structural.length > 0) return { ok: false, stage: 'structure', errors: structural };
  const typed = value as T;
  const semantic = semantics(typed);
  if (semantic.length > 0) return { ok: false, stage: 'semantics', errors: semantic };
  return { ok: true, value: typed };
}

function parseWith<T>(text: string, validate: (value: unknown) => Validation<T>): Validation<T> {
  let value: unknown;
  try {
    value = parseStrictJson(text);
  } catch (error) {
    if (!(error instanceof StrictJsonError)) throw error;
    return { ok: false, stage: 'syntax', errors: [error.message] };
  }
  return validate(value);
}

function experimentSemantics(experiment: Experiment): string[] {
  const { application, database } = experiment.architecture;
  const total = application.replicas * application.db_pool_size;
  const budget = database.max_connections - RESERVED_DB_CONNECTIONS;
  return total > budget
    ? [
        `replicas * db_pool_size = ${total} exceeds max_connections - ${RESERVED_DB_CONNECTIONS} = ${budget}; ` +
          'reduce replicas or db_pool_size, or raise max_connections',
      ]
    : [];
}

function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

function resultSemantics(result: SharedResult): string[] {
  const errors = experimentSemantics(result.experiment).map((e) => `experiment: ${e}`);
  const { counts, metrics } = result;
  if (result.status !== 'completed' || counts === null || metrics === null) return errors;
  const { workload, success_criteria } = result.experiment;
  const require = (condition: boolean, message: string): void => {
    if (!condition) errors.push(message);
  };

  require(result.cleanup_status !== 'failed', 'a run whose cleanup failed cannot be completed');
  require(
    result.observation_seconds === workload.duration_seconds,
    'observation_seconds must equal duration_seconds for a completed report',
  );
  require(
    counts.attempted === counts.successful + counts.failed,
    'attempted must equal successful + failed',
  );
  require(counts.timeouts <= counts.failed, 'timeouts must not exceed failed');
  require(
    close(
      metrics.successful_throughput_rps,
      counts.window_successful_completions / workload.duration_seconds,
    ),
    'throughput must equal window_successful_completions / duration_seconds',
  );
  const rate = errorRatePercent(counts);
  require(
    rate === null || metrics.error_rate_percent === null
      ? rate === metrics.error_rate_percent
      : close(rate, metrics.error_rate_percent),
    'error_rate_percent must equal 100 * failed / attempted (null when nothing was attempted)',
  );
  const { p50_latency_ms: p50, p95_latency_ms: p95, p99_latency_ms: p99 } = metrics;
  if (counts.successful === 0) {
    require(
      p50 === null && p95 === null && p99 === null,
      'latency percentiles must be null without successful requests',
    );
  } else if (p50 === null || p95 === null || p99 === null) {
    errors.push('latency percentiles must be defined when requests succeeded');
  } else {
    require(p50 <= p95 && p95 <= p99, 'latency percentiles must be non-decreasing');
    require(
      p99 < workload.request_timeout_ms,
      'successful latency must be below request_timeout_ms',
    );
  }
  require(
    result.evaluation === evaluateCriteria(metrics, success_criteria),
    'evaluation does not match the success criteria',
  );
  return errors;
}

export const validateExperiment = (value: unknown): Validation<Experiment> =>
  validateWith(experimentSchema, experimentSemantics, value);
export const validateProfile = (value: unknown): Validation<ModelProfile> =>
  validateWith<ModelProfile>(profileSchema, () => [], value);
export const validateResult = (value: unknown): Validation<SharedResult> =>
  validateWith(resultSchema, resultSemantics, value);

export const parseExperiment = (text: string): Validation<Experiment> =>
  parseWith(text, validateExperiment);
export const parseProfile = (text: string): Validation<ModelProfile> =>
  parseWith(text, validateProfile);
export const parseResult = (text: string): Validation<SharedResult> =>
  parseWith(text, validateResult);
