import type { Experiment, ModelProfile, SharedResult } from '../domain/types.ts';
import { nonCompletedResult, type Diagnostics } from '../engine/report.ts';
import type { Progress } from '../engine/simulation.ts';
import type { RunMessage, WorkerMessage } from './protocol.ts';

export const WATCHDOG_MS = 30_000;

/** The part of Worker the client uses, so tests can substitute it. */
export interface WorkerLike {
  onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: RunMessage): void;
  terminate(): void;
}

export interface RunRequest {
  readonly runId: string;
  readonly experiment: Experiment;
  readonly profile: ModelProfile;
  readonly trace: boolean;
}

export interface RunOutcome {
  /** `ended`: the engine returned a report (completed, or failed at a limit). */
  readonly kind: 'ended' | 'cancelled' | 'watchdog' | 'error';
  readonly result: SharedResult;
  readonly diagnostics: Diagnostics | null;
  /** Wall time from posting the request to this outcome. */
  readonly wallMs: number;
}

interface ActiveRun {
  readonly request: RunRequest;
  readonly startedAt: number;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly onProgress: (progress: Progress) => void;
  readonly resolve: (outcome: RunOutcome) => void;
}

/**
 * Runs one simulation at a time in a worker. The engine loop never yields, so cancel and the
 * watchdog terminate the worker; the next run gets a fresh one.
 */
export class SimulationClient {
  private readonly createWorker: () => WorkerLike;
  private readonly watchdogMs: number;
  private worker: WorkerLike | null = null;
  private active: ActiveRun | null = null;

  constructor(createWorker: () => WorkerLike, watchdogMs = WATCHDOG_MS) {
    this.createWorker = createWorker;
    this.watchdogMs = watchdogMs;
  }

  run(request: RunRequest, onProgress: (progress: Progress) => void): Promise<RunOutcome> {
    if (this.active !== null) return Promise.reject(new Error('A simulation is already running'));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.abort('watchdog', 'failed', `Stopped by the ${this.watchdogMs / 1000}s watchdog before completing.`);
      }, this.watchdogMs);
      this.active = { request, startedAt: performance.now(), timer, onProgress, resolve };
      try {
        this.worker ??= this.startWorker();
        this.worker.postMessage({ type: 'run', ...request });
      } catch (error) {
        this.abort('error', 'failed', `The simulation worker could not start: ${String(error)}`);
      }
    });
  }

  cancel(): void {
    this.abort('cancelled', 'cancelled', 'Cancelled by the user.');
  }

  private startWorker(): WorkerLike {
    const worker = this.createWorker();
    worker.onmessage = (event) => {
      if (worker === this.worker) this.receive(event.data);
    };
    worker.onerror = (event) => {
      if (worker === this.worker) {
        // A script that never loaded reports no message.
        this.abort('error', 'failed', event.message
          ? `The simulation worker crashed: ${event.message}`
          : 'The simulation could not start because part of ArchLab did not load. Check the connection and run again. If that fails, reload the page.');
      }
    };
    return worker;
  }

  private receive(message: WorkerMessage): void {
    const { active } = this;
    if (active === null || message.runId !== active.request.runId) return;
    switch (message.type) {
      case 'progress':
        active.onProgress(message.progress);
        return;
      case 'result':
        this.settle('ended', message.run.result, message.run.diagnostics);
        return;
      case 'error':
        this.abort('error', 'failed', `Simulation error: ${message.message}`);
        return;
    }
  }

  private abort(kind: 'cancelled' | 'watchdog' | 'error', status: 'failed' | 'cancelled', reason: string): void {
    if (this.active === null) return;
    this.worker?.terminate();
    this.worker = null;
    const { runId, experiment, profile } = this.active.request;
    this.settle(kind, nonCompletedResult(runId, experiment, profile, status, reason), null);
  }

  private settle(kind: RunOutcome['kind'], result: SharedResult, diagnostics: Diagnostics | null): void {
    const { active } = this;
    if (active === null) return;
    this.active = null;
    clearTimeout(active.timer);
    active.resolve({ kind, result, diagnostics, wallMs: performance.now() - active.startedAt });
  }
}
