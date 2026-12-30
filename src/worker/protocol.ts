import type { Experiment, ModelProfile } from '../domain/types.ts';
import type { PredictionRun } from '../engine/report.ts';
import type { Progress } from '../engine/simulation.ts';

/** Page to worker. Cancelling is not a message: the page terminates the worker (see client.ts). */
export interface RunMessage {
  readonly type: 'run';
  readonly runId: string;
  readonly experiment: Experiment;
  readonly profile: ModelProfile;
  readonly trace: boolean;
}

/** Worker to page. Every message names its run, so late messages can be ignored. */
export type WorkerMessage =
  | { readonly type: 'progress'; readonly runId: string; readonly progress: Progress }
  | { readonly type: 'result'; readonly runId: string; readonly run: PredictionRun }
  | { readonly type: 'error'; readonly runId: string; readonly message: string };
