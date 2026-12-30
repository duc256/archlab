/** Typed views of the shared v1.0 contract (contracts/*.schema.json) and the ArchLab model profile. */

export interface Experiment {
  readonly schema_version: '1.0';
  readonly name: string;
  readonly architecture: {
    readonly load_balancer: { readonly strategy: 'round_robin' };
    readonly application: {
      readonly type: 'catalog-api-v1';
      readonly replicas: number;
      readonly cpu_millicores: number;
      readonly memory_mib: number;
      readonly db_pool_size: number;
    };
    readonly database: {
      readonly type: 'postgresql';
      readonly cpu_millicores: number;
      readonly memory_mib: number;
      readonly max_connections: number;
    };
    readonly cache: { readonly enabled: false };
  };
  readonly dataset: { readonly product_count: number; readonly seed: number };
  readonly workload: {
    readonly type: 'closed';
    readonly virtual_users: number;
    readonly think_time_ms: number;
    readonly request_timeout_ms: number;
    readonly warmup_seconds: number;
    readonly duration_seconds: number;
    readonly access_pattern: 'uniform';
    readonly seed: number;
  };
  readonly success_criteria: SuccessCriteria;
}

export interface SuccessCriteria {
  readonly min_throughput_rps: number;
  readonly max_p95_latency_ms: number;
  readonly max_error_rate_percent: number;
}

/** Order defines the stage index used by the service RNG (modeling-v1.md). Do not reorder. */
export const STAGE_NAMES = [
  'balancer_ingress',
  'api_pre',
  'database',
  'api_post',
  'balancer_egress',
] as const;
export type StageName = (typeof STAGE_NAMES)[number];

export interface StageDemand {
  readonly distribution: 'fixed' | 'exponential';
  readonly mean_cpu_us: number;
}

export interface ModelProfile {
  readonly schema_version: 'archlab-model-1.0';
  readonly profile_id: string;
  readonly kind: 'illustrative' | 'calibrated';
  readonly model: 'continuous-quota-v1';
  readonly service_seed: number;
  readonly stages: Readonly<Record<StageName, StageDemand>>;
  readonly links: { readonly host_one_way_us: number; readonly internal_one_way_us: number };
  readonly calibration_refs: readonly string[];
  readonly limitations: readonly string[];
}

export interface Counts {
  readonly attempted: number;
  readonly successful: number;
  readonly failed: number;
  readonly timeouts: number;
  readonly window_successful_completions: number;
}

export interface Metrics {
  readonly successful_throughput_rps: number;
  readonly p50_latency_ms: number | null;
  readonly p95_latency_ms: number | null;
  readonly p99_latency_ms: number | null;
  readonly error_rate_percent: number | null;
}

export type JsonObject = Readonly<Record<string, unknown>>;

export interface SharedResult {
  readonly schema_version: '1.0';
  readonly result_id: string;
  readonly result_type: 'measured' | 'predicted';
  readonly experiment: Experiment;
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly observation_seconds: number;
  readonly counts: Counts | null;
  readonly metrics: Metrics | null;
  readonly provenance: {
    readonly engine_version: string;
    readonly reference_version: string;
    readonly metric_policy: 'window-cohort-v1';
    readonly synthetic_fixture: boolean;
    readonly environment: JsonObject | null;
    readonly model_profile: JsonObject | null;
  };
  readonly evaluation: 'pass' | 'fail' | 'not_evaluated';
  readonly cleanup_status: 'succeeded' | 'failed' | 'not_required' | 'not_attempted';
  readonly warnings: readonly string[];
  readonly components: JsonObject;
}

export const REFERENCE_VERSION = 'catalog-api-v1';
export const METRIC_POLICY = 'window-cohort-v1';

/** Fixed balancer limits from the shared contract. Never tuned. */
export const BALANCER_CPU_MILLICORES = 250;
export const BALANCER_MEMORY_MIB = 128;
/** Connection slots the contract reserves for system/admin/readiness use. */
export const RESERVED_DB_CONNECTIONS = 5;
