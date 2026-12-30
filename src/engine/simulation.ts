import {
  exponentialFrom,
  productIdFrom,
  productStreamState,
  serviceStreamState,
  streamValue,
} from '../domain/rng.ts';
import { STAGE_NAMES, type Counts, type Metrics } from '../domain/types.ts';
import { InvariantError, SimulationLimitError } from './errors.ts';
import { makeWindow } from './levelTracker.ts';
import { serviceDurationUs, type CpuSpec, type ModelPlan } from './plan.ts';
import { SlotResource, type SlotJob, type WaitNode } from './resource.ts';
import { PRIORITY, Scheduler } from './scheduler.ts';
import { CohortStats } from './stats.ts';
import { TraceRecorder, type TraceEvent, type TraceSummary, type TraceType } from './trace.ts';

export interface EngineLimits {
  readonly maxAttempts: number;
  readonly maxEvents: number;
  readonly maxPendingEvents: number;
  readonly maxTraceEvents: number;
  readonly maxBins: number;
}

export const DEFAULT_LIMITS: EngineLimits = {
  maxAttempts: 500_000,
  maxEvents: 5_000_000,
  maxPendingEvents: 2_000_000,
  maxTraceEvents: 20_000,
  maxBins: 600,
};

const MIN_BIN_WIDTH_US = 100_000;
/** Upper bound on trace records per request, used to choose the sampling rate. */
const TRACE_EVENTS_PER_REQUEST = 26;

/** Stage indices; must match STAGE_NAMES. */
const INGRESS = 0;
const API_PRE = 1;
const DATABASE = 2;
const API_POST = 3;
const EGRESS = 4;

/** What a request is doing. Each phase ends with exactly one transition event. */
type Phase =
  | 'link_to_balancer'
  | 'balancer_ingress'
  | 'link_to_api'
  | 'api_pre'
  | 'pool_wait'
  | 'link_to_database'
  | 'database'
  | 'link_from_database'
  | 'api_post'
  | 'link_from_api'
  | 'balancer_egress'
  | 'link_to_host'
  | 'terminal';

interface Request extends SlotJob<Request> {
  readonly id: number;
  readonly user: number;
  /** 0-based attempt number of this user; selects its RNG draws. */
  readonly attempt: number;
  readonly productId: number;
  readonly startUs: number;
  readonly deadlineUs: number;
  readonly traced: boolean;
  phase: Phase;
  replica: number;
  waiting: WaitNode<Request> | null;
  cpu: SlotResource<Request> | null;
  pool: SlotResource<Request> | null;
}

type SimEvent =
  | { readonly kind: 'start'; readonly user: number }
  | { readonly kind: 'deadline'; readonly request: Request }
  /** `phase` is the token: a transition for a phase the request has left is stale. */
  | { readonly kind: 'transition'; readonly request: Request; readonly phase: Phase };

export interface ResourceReport {
  readonly id: string;
  readonly kind: 'cpu' | 'connection_pool';
  readonly slots: number;
  readonly millicores: number | null;
  readonly modeled_busy_fraction: number;
  readonly mean_queue_length: number;
  readonly peak_queue_length: number;
  readonly arrivals_in_window: number;
  readonly wait_samples: number;
  readonly mean_wait_ms: number | null;
  readonly max_wait_ms: number | null;
  readonly abandoned_waits: number;
}

export interface ResourceSeries {
  readonly id: string;
  readonly mean_busy_slots: readonly number[];
  readonly mean_queue_length: readonly number[];
}

/** Exact request counts per time-series bin, plus what happened after the last bin. */
export interface OutcomeSeries {
  readonly started: readonly number[];
  readonly succeeded: readonly number[];
  readonly timed_out: readonly number[];
  readonly succeeded_during_drain: number;
  readonly timed_out_during_drain: number;
}

export interface SimulationOutput {
  readonly counts: Counts;
  readonly metrics: Metrics;
  readonly resources: readonly ResourceReport[];
  readonly stageCompletionsInWindow: Readonly<Record<string, number>>;
  readonly routedInWindow: readonly number[];
  readonly routedTotal: readonly number[];
  readonly totals: {
    readonly attempts: number;
    readonly successes: number;
    readonly timeouts: number;
    readonly events: number;
    readonly peakPendingEvents: number;
    readonly peakActiveRequests: number;
    readonly endUs: number;
  };
  readonly binWidthUs: number;
  readonly series: readonly ResourceSeries[];
  readonly outcomes: OutcomeSeries;
  readonly trace: readonly TraceEvent[];
  readonly traceSummary: TraceSummary;
}

export interface Progress {
  readonly virtualUs: number;
  readonly horizonUs: number;
  readonly events: number;
  readonly attempts: number;
}

/** Test hook: sees every terminal request. Observation only. */
export interface TerminalRecord {
  readonly requestId: number;
  readonly user: number;
  readonly attempt: number;
  readonly productId: number;
  readonly replica: number;
  readonly startUs: number;
  readonly endUs: number;
  readonly outcome: 'success' | 'timeout';
}

export interface SimulationOptions {
  readonly trace?: boolean;
  readonly limits?: Partial<EngineLimits>;
  readonly onTerminal?: (record: TerminalRecord) => void;
}

/** Baseline route: users -> balancer -> API replicas -> pool -> database, and back. */
export class Simulation {
  private readonly plan: ModelPlan;
  private readonly limits: EngineLimits;
  private readonly scheduler: Scheduler<SimEvent>;
  private readonly stats: CohortStats;
  private readonly trace: TraceRecorder;
  private readonly onTerminal: ((record: TerminalRecord) => void) | undefined;
  private readonly admissionEndUs: number;
  private readonly binWidthUs: number;

  private readonly balancer: SlotResource<Request>;
  private readonly apis: SlotResource<Request>[] = [];
  private readonly pools: SlotResource<Request>[] = [];
  private readonly database: SlotResource<Request>;

  private readonly productStates: Uint32Array;
  private readonly serviceStates: Uint32Array;
  private readonly attemptsByUser: Uint32Array;
  private readonly userBusy: Uint8Array;

  private readonly stageCompletions = STAGE_NAMES.map(() => 0);
  private readonly routedInWindow: number[];
  private readonly routedTotal: number[];
  private readonly startedBins: Uint32Array;
  private readonly succeededBins: Uint32Array;
  private readonly timedOutBins: Uint32Array;
  private nextReplica = 0;
  private attempts = 0;
  private successes = 0;
  private timeouts = 0;
  private active = 0;
  private peakActive = 0;
  private pendingStarts = 0;

  constructor(plan: ModelPlan, options: SimulationOptions = {}) {
    this.plan = plan;
    this.limits = { ...DEFAULT_LIMITS, ...options.limits };
    this.onTerminal = options.onTerminal;
    this.scheduler = new Scheduler(this.limits);
    this.stats = new CohortStats(plan.warmupUs, plan.measureUs);
    this.admissionEndUs = plan.warmupUs + plan.measureUs;

    const window = makeWindow(plan.warmupUs, this.admissionEndUs, this.limits.maxBins, MIN_BIN_WIDTH_US);
    this.binWidthUs = window.binWidthUs;
    // One extra slot collects everything after admission ends.
    const outcomeSlots = Math.ceil(this.admissionEndUs / this.binWidthUs) + 1;
    this.startedBins = new Uint32Array(outcomeSlots);
    this.succeededBins = new Uint32Array(outcomeSlots);
    this.timedOutBins = new Uint32Array(outcomeSlots);
    const cpuGranted = (request: Request, resource: SlotResource<Request>): void => {
      this.startService(request, resource);
    };
    this.balancer = new SlotResource('balancer', plan.balancer.slots, window, cpuGranted);
    this.database = new SlotResource('db', plan.database.slots, window, cpuGranted);
    for (let i = 1; i <= plan.replicas; i += 1) {
      this.apis.push(new SlotResource(`api-${i}`, plan.api.slots, window, cpuGranted));
      this.pools.push(
        new SlotResource(`api-${i}.pool`, plan.poolSize, window, (request, pool) => {
          request.pool = pool;
          this.note(request, 'granted', pool.id);
          this.travel(request, 'link_to_database', plan.internalLinkUs);
        }),
      );
    }
    this.routedInWindow = this.apis.map(() => 0);
    this.routedTotal = this.apis.map(() => 0);

    const stageCount = STAGE_NAMES.length;
    this.productStates = new Uint32Array(plan.users);
    this.serviceStates = new Uint32Array(plan.users * stageCount);
    this.attemptsByUser = new Uint32Array(plan.users);
    this.userBusy = new Uint8Array(plan.users);
    for (let user = 0; user < plan.users; user += 1) {
      this.productStates[user] = productStreamState(plan.productSeed, user);
      for (let stage = 0; stage < stageCount; stage += 1) {
        this.serviceStates[user * stageCount + stage] = serviceStreamState(plan.serviceSeed, user, stage);
      }
    }
    this.trace = new TraceRecorder(options.trace ?? false, this.traceSampleEvery(), this.limits.maxTraceEvents);
    for (let user = 0; user < plan.users; user += 1) this.scheduleStart(user, 0);
  }

  /** Processes up to `maxEvents` events. Returns true once every request is terminal. */
  advance(maxEvents: number): boolean {
    return this.scheduler.run(
      (event) => {
        this.dispatch(event);
      },
      () => this.active === 0 && this.pendingStarts === 0,
      maxEvents,
    );
  }

  progress(): Progress {
    return {
      virtualUs: this.scheduler.nowUs,
      horizonUs: this.admissionEndUs + this.plan.timeoutUs,
      events: this.scheduler.processed,
      attempts: this.attempts,
    };
  }

  /** Final statistics. Only valid after `advance` returned true. */
  finish(): SimulationOutput {
    this.checkDrained();
    const resources = this.allResources();
    for (const { resource } of resources) {
      resource.busy.advance(this.admissionEndUs);
      resource.queue.advance(this.admissionEndUs);
    }
    return {
      counts: this.stats.counts(),
      metrics: this.stats.metrics(),
      resources: resources.map(({ resource, cpu }) => this.describe(resource, cpu)),
      stageCompletionsInWindow: Object.fromEntries(
        STAGE_NAMES.map((name, i) => [name, this.stageCompletions[i] ?? 0]),
      ),
      routedInWindow: [...this.routedInWindow],
      routedTotal: [...this.routedTotal],
      totals: {
        attempts: this.attempts,
        successes: this.successes,
        timeouts: this.timeouts,
        events: this.scheduler.processed,
        peakPendingEvents: this.scheduler.peakPending,
        peakActiveRequests: this.peakActive,
        endUs: this.scheduler.nowUs,
      },
      binWidthUs: this.binWidthUs,
      series: resources.map(({ resource }) => ({
        id: resource.id,
        mean_busy_slots: resource.busy.binMeans(),
        mean_queue_length: resource.queue.binMeans(),
      })),
      outcomes: {
        started: Array.from(this.startedBins.subarray(0, -1)),
        succeeded: Array.from(this.succeededBins.subarray(0, -1)),
        timed_out: Array.from(this.timedOutBins.subarray(0, -1)),
        succeeded_during_drain: this.succeededBins.at(-1) ?? 0,
        timed_out_during_drain: this.timedOutBins.at(-1) ?? 0,
      },
      trace: this.trace.events,
      traceSummary: this.trace.summary(),
    };
  }

  private dispatch(event: SimEvent): void {
    switch (event.kind) {
      case 'start':
        this.pendingStarts -= 1;
        this.startRequest(event.user);
        return;
      case 'deadline':
        if (event.request.phase !== 'terminal') this.timeOut(event.request);
        return;
      case 'transition':
        // Phases never repeat within a request, so a phase mismatch means the event is stale.
        if (event.request.phase === event.phase) this.transition(event.request);
        return;
    }
  }

  private scheduleStart(user: number, atUs: number): void {
    if (atUs >= this.admissionEndUs) return;
    this.pendingStarts += 1;
    this.scheduler.schedule(atUs, PRIORITY.start, { kind: 'start', user });
  }

  private startRequest(user: number): void {
    if (this.attempts >= this.limits.maxAttempts) {
      throw new SimulationLimitError(
        'request_attempts',
        `More than ${this.limits.maxAttempts} request attempts. Reduce virtual_users or duration_seconds, or raise think_time_ms.`,
      );
    }
    if (this.userBusy[user] !== 0) throw new InvariantError(`user ${user} already has a request`);
    this.userBusy[user] = 1;
    const now = this.scheduler.nowUs;
    const id = this.attempts;
    const attempt = this.attemptsByUser[user] ?? 0;
    this.attempts += 1;
    this.attemptsByUser[user] = attempt + 1;
    this.active += 1;
    if (this.active > this.peakActive) this.peakActive = this.active;

    const request: Request = {
      id,
      user,
      attempt,
      productId: productIdFrom(streamValue(this.productStates[user] ?? 0, attempt), this.plan.productCount),
      startUs: now,
      deadlineUs: now + this.plan.timeoutUs,
      traced: this.trace.sample(id),
      phase: 'link_to_balancer',
      replica: -1,
      waiting: null,
      cpu: null,
      pool: null,
    };
    this.stats.started(now);
    this.countOutcome(this.startedBins);
    this.note(request, 'start', null);
    this.scheduler.schedule(request.deadlineUs, PRIORITY.deadline, { kind: 'deadline', request });
    this.travel(request, 'link_to_balancer', this.plan.hostLinkUs);
  }

  /** Runs when the request's current phase ends. */
  private transition(request: Request): void {
    const internal = this.plan.internalLinkUs;
    switch (request.phase) {
      case 'link_to_balancer':
        this.enter(request, 'balancer_ingress', this.balancer);
        return;
      case 'balancer_ingress':
        this.leaveCpu(request, INGRESS);
        this.route(request);
        this.travel(request, 'link_to_api', internal);
        return;
      case 'link_to_api':
        this.enter(request, 'api_pre', this.replicaResource(this.apis, request));
        return;
      case 'api_pre':
        this.leaveCpu(request, API_PRE);
        this.enter(request, 'pool_wait', this.replicaResource(this.pools, request));
        return;
      case 'link_to_database':
        this.enter(request, 'database', this.database);
        return;
      case 'database':
        this.leaveCpu(request, DATABASE);
        this.travel(request, 'link_from_database', internal);
        return;
      case 'link_from_database':
        this.releasePool(request);
        this.enter(request, 'api_post', this.replicaResource(this.apis, request));
        return;
      case 'api_post':
        this.leaveCpu(request, API_POST);
        this.travel(request, 'link_from_api', internal);
        return;
      case 'link_from_api':
        this.enter(request, 'balancer_egress', this.balancer);
        return;
      case 'balancer_egress':
        this.leaveCpu(request, EGRESS);
        this.travel(request, 'link_to_host', this.plan.hostLinkUs);
        return;
      case 'link_to_host':
        this.successes += 1;
        this.stats.succeeded(request.startUs, this.scheduler.nowUs);
        this.countOutcome(this.succeededBins);
        this.finalize(request, 'success');
        return;
      case 'pool_wait':
      case 'terminal':
        throw new InvariantError(`unexpected transition from ${request.phase}`);
    }
  }

  private travel(request: Request, phase: Phase, delayUs: number): void {
    request.phase = phase;
    this.scheduleTransition(request, delayUs);
  }

  private scheduleTransition(request: Request, delayUs: number): void {
    this.scheduler.schedule(this.scheduler.nowUs + delayUs, PRIORITY.transition, {
      kind: 'transition',
      request,
      phase: request.phase,
    });
  }

  private enter(request: Request, phase: Phase, resource: SlotResource<Request>): void {
    request.phase = phase;
    this.note(request, 'arrive', resource.id);
    if (!resource.acquire(request, this.scheduler.nowUs)) this.note(request, 'queued', resource.id);
  }

  /** A CPU slot was granted: service starts now. */
  private startService(request: Request, resource: SlotResource<Request>): void {
    request.cpu = resource;
    this.note(request, 'granted', resource.id);
    this.scheduleTransition(request, this.serviceTimeUs(request));
  }

  private serviceTimeUs(request: Request): number {
    switch (request.phase) {
      case 'balancer_ingress':
        return this.drawServiceUs(request, INGRESS, this.plan.balancer);
      case 'api_pre':
        return this.drawServiceUs(request, API_PRE, this.plan.api);
      case 'database':
        return this.drawServiceUs(request, DATABASE, this.plan.database);
      case 'api_post':
        return this.drawServiceUs(request, API_POST, this.plan.api);
      case 'balancer_egress':
        return this.drawServiceUs(request, EGRESS, this.plan.balancer);
      default:
        throw new InvariantError(`no service in phase ${request.phase}`);
    }
  }

  /**
   * Draw k of a user's stage stream belongs to that user's k-th attempt, even if an earlier
   * attempt timed out before reaching the stage. Demands therefore depend only on seed, user,
   * stage and attempt, never on congestion.
   */
  private drawServiceUs(request: Request, stage: number, cpu: CpuSpec): number {
    const demand = this.plan.stages[stage];
    if (demand === undefined) throw new InvariantError(`no demand for stage ${stage}`);
    if (demand.distribution === 'fixed') return serviceDurationUs(cpu, demand.mean_cpu_us);
    const state = this.serviceStates[request.user * STAGE_NAMES.length + stage] ?? 0;
    const value = streamValue(state, request.attempt);
    return serviceDurationUs(cpu, exponentialFrom(value, demand.mean_cpu_us));
  }

  private leaveCpu(request: Request, stage: number): void {
    const cpu = request.cpu;
    if (cpu === null) throw new InvariantError(`request ${request.id} finished service without a CPU slot`);
    const now = this.scheduler.nowUs;
    request.cpu = null;
    if (this.stats.inWindow(now)) this.stageCompletions[stage] = (this.stageCompletions[stage] ?? 0) + 1;
    this.note(request, 'service_end', cpu.id);
    cpu.release(now);
  }

  private releasePool(request: Request): void {
    const pool = request.pool;
    if (pool === null) throw new InvariantError(`request ${request.id} holds no connection`);
    request.pool = null;
    this.note(request, 'pool_released', pool.id);
    pool.release(this.scheduler.nowUs);
  }

  /** Round robin over completed ingress visits. */
  private route(request: Request): void {
    const replica = this.nextReplica;
    this.nextReplica = (replica + 1) % this.plan.replicas;
    request.replica = replica;
    this.routedTotal[replica] = (this.routedTotal[replica] ?? 0) + 1;
    if (this.stats.inWindow(this.scheduler.nowUs)) {
      this.routedInWindow[replica] = (this.routedInWindow[replica] ?? 0) + 1;
    }
    this.note(request, 'routed', `api-${replica + 1}`);
  }

  private replicaResource(list: readonly SlotResource<Request>[], request: Request): SlotResource<Request> {
    const resource = list[request.replica];
    if (resource === undefined) throw new InvariantError(`request ${request.id} was never routed`);
    return resource;
  }

  /** Deadline reached: give up every queue position and slot at once, then finalize. */
  private timeOut(request: Request): void {
    const now = this.scheduler.nowUs;
    request.phase = 'terminal';
    this.note(request, 'timeout', null);
    const { waiting, cpu, pool } = request;
    if (waiting !== null) (waiting.resource as SlotResource<Request>).abandon(request, now);
    request.cpu = null;
    request.pool = null;
    cpu?.release(now);
    pool?.release(now);
    this.timeouts += 1;
    this.stats.timedOut(request.startUs);
    this.countOutcome(this.timedOutBins);
    this.finalize(request, 'timeout');
  }

  private finalize(request: Request, outcome: 'success' | 'timeout'): void {
    const now = this.scheduler.nowUs;
    if (request.waiting !== null || request.cpu !== null || request.pool !== null) {
      throw new InvariantError(`request ${request.id} ended while holding resources`);
    }
    if (outcome === 'success') this.note(request, 'success', null);
    request.phase = 'terminal';
    this.active -= 1;
    this.userBusy[request.user] = 0;
    this.onTerminal?.({
      requestId: request.id,
      user: request.user,
      attempt: request.attempt,
      productId: request.productId,
      replica: request.replica,
      startUs: request.startUs,
      endUs: now,
      outcome,
    });
    this.scheduleStart(request.user, now + this.plan.thinkUs);
  }

  private countOutcome(bins: Uint32Array): void {
    const now = this.scheduler.nowUs;
    const bin = now < this.admissionEndUs ? Math.floor(now / this.binWidthUs) : bins.length - 1;
    bins[bin] = (bins[bin] ?? 0) + 1;
  }

  private note(request: Request, type: TraceType, resource: string | null): void {
    if (request.traced) this.trace.record(this.scheduler.nowUs, request.id, request.user, type, resource);
  }

  /** Chooses a sampling rate at which the whole run should fit in the trace buffer. */
  private traceSampleEvery(): number {
    const { plan } = this;
    const zeroLoadUs =
      2 * plan.hostLinkUs +
      4 * plan.internalLinkUs +
      [plan.balancer, plan.api, plan.database, plan.api, plan.balancer].reduce(
        (sum, cpu, i) => sum + serviceDurationUs(cpu, plan.stages[i]?.mean_cpu_us ?? 0),
        0,
      );
    const perUser = Math.ceil(this.admissionEndUs / (plan.thinkUs + zeroLoadUs));
    const upperBound = Math.min(plan.users * perUser, this.limits.maxAttempts) * TRACE_EVENTS_PER_REQUEST;
    return Math.max(1, Math.ceil(upperBound / this.limits.maxTraceEvents));
  }

  private allResources(): { resource: SlotResource<Request>; cpu: CpuSpec | null }[] {
    return [
      { resource: this.balancer, cpu: this.plan.balancer },
      ...this.apis.flatMap((api, i) => {
        const pool = this.pools[i];
        if (pool === undefined) throw new InvariantError('replica without a pool');
        return [
          { resource: api, cpu: this.plan.api },
          { resource: pool, cpu: null },
        ];
      }),
      { resource: this.database, cpu: this.plan.database },
    ];
  }

  private describe(resource: SlotResource<Request>, cpu: CpuSpec | null): ResourceReport {
    const { waits } = resource;
    return {
      id: resource.id,
      kind: cpu === null ? 'connection_pool' : 'cpu',
      slots: resource.slots,
      millicores: cpu === null ? null : cpu.millicores,
      modeled_busy_fraction: resource.busy.areaUs / (resource.slots * this.plan.measureUs),
      mean_queue_length: resource.queue.areaUs / this.plan.measureUs,
      peak_queue_length: resource.queue.peak,
      arrivals_in_window: waits.arrivals,
      wait_samples: waits.granted,
      mean_wait_ms: waits.granted === 0 ? null : waits.totalWaitUs / waits.granted / 1000,
      max_wait_ms: waits.granted === 0 ? null : waits.maxWaitUs / 1000,
      abandoned_waits: waits.abandoned,
    };
  }

  private checkDrained(): void {
    if (this.active !== 0 || this.pendingStarts !== 0) {
      throw new InvariantError('finish() called before every request was terminal');
    }
    if (this.attempts !== this.successes + this.timeouts) throw new InvariantError('lost requests');
    if (this.scheduler.nowUs > this.admissionEndUs + this.plan.timeoutUs) {
      throw new InvariantError('drain passed its horizon');
    }
    for (const { resource } of this.allResources()) {
      const { waits } = resource;
      if (resource.busyCount !== 0 || resource.queuedCount !== 0) {
        throw new InvariantError(`${resource.id} is still in use after drain`);
      }
      if (waits.arrivals !== waits.granted + waits.abandoned) {
        throw new InvariantError(`${resource.id} lost a visit`);
      }
    }
  }
}
