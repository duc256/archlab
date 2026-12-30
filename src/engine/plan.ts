import {
  BALANCER_CPU_MILLICORES,
  STAGE_NAMES,
  type Experiment,
  type ModelProfile,
  type StageDemand,
} from '../domain/types.ts';

/** CPU quota as ceil(q) FIFO slots, each running at rate q / ceil(q). */
export interface CpuSpec {
  readonly millicores: number;
  readonly slots: number;
}

export function cpuSpec(millicores: number): CpuSpec {
  return { millicores, slots: Math.ceil(millicores / 1000) };
}

/** Virtual duration of a visit needing `demandUs` CPU microseconds at one full CPU. */
export function serviceDurationUs(cpu: CpuSpec, demandUs: number): number {
  return Math.max(1, Math.ceil((demandUs * cpu.slots * 1000) / cpu.millicores));
}

/** Complete engine input in integer microseconds. Tests build these directly for tiny cases. */
export interface ModelPlan {
  readonly users: number;
  readonly thinkUs: number;
  readonly timeoutUs: number;
  readonly warmupUs: number;
  readonly measureUs: number;
  readonly productCount: number;
  readonly productSeed: number;
  readonly serviceSeed: number;
  /** Indexed like STAGE_NAMES. */
  readonly stages: readonly StageDemand[];
  readonly hostLinkUs: number;
  readonly internalLinkUs: number;
  readonly replicas: number;
  readonly poolSize: number;
  readonly balancer: CpuSpec;
  readonly api: CpuSpec;
  readonly database: CpuSpec;
}

/** Maps the validated shared experiment and model profile to engine input. */
export function compilePlan(experiment: Experiment, profile: ModelProfile): ModelPlan {
  const { architecture, dataset, workload } = experiment;
  return {
    users: workload.virtual_users,
    thinkUs: workload.think_time_ms * 1000,
    timeoutUs: workload.request_timeout_ms * 1000,
    warmupUs: workload.warmup_seconds * 1_000_000,
    measureUs: workload.duration_seconds * 1_000_000,
    productCount: dataset.product_count,
    productSeed: workload.seed,
    serviceSeed: profile.service_seed,
    stages: STAGE_NAMES.map((name) => profile.stages[name]),
    hostLinkUs: profile.links.host_one_way_us,
    internalLinkUs: profile.links.internal_one_way_us,
    replicas: architecture.application.replicas,
    poolSize: architecture.application.db_pool_size,
    balancer: cpuSpec(BALANCER_CPU_MILLICORES),
    api: cpuSpec(architecture.application.cpu_millicores),
    database: cpuSpec(architecture.database.cpu_millicores),
  };
}
