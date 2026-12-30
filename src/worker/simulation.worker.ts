/// <reference lib="webworker" />
import { validateExperiment, validateProfile, validateResult } from '../domain/validate.ts';
import { predict } from '../engine/report.ts';
import type { RunMessage, WorkerMessage } from './protocol.ts';

const PROGRESS_INTERVAL_MS = 100;

function post(message: WorkerMessage): void {
  self.postMessage(message);
}

function execute({ runId, experiment, profile, trace }: RunMessage): void {
  const checkedExperiment = validateExperiment(experiment);
  const checkedProfile = validateProfile(profile);
  if (!checkedExperiment.ok) throw new Error(`Invalid experiment: ${checkedExperiment.errors.join('; ')}`);
  if (!checkedProfile.ok) throw new Error(`Invalid model profile: ${checkedProfile.errors.join('; ')}`);

  let lastPost = performance.now();
  const run = predict(runId, checkedExperiment.value, checkedProfile.value, {
    trace,
    onProgress: (progress) => {
      const now = performance.now();
      if (now - lastPost < PROGRESS_INTERVAL_MS) return;
      lastPost = now;
      post({ type: 'progress', runId, progress });
    },
  });
  const checkedResult = validateResult(run.result);
  if (!checkedResult.ok) throw new Error(`Engine produced an invalid report: ${checkedResult.errors.join('; ')}`);
  post({ type: 'result', runId, run });
}

self.onmessage = (event: MessageEvent<RunMessage>): void => {
  try {
    execute(event.data);
  } catch (error) {
    post({ type: 'error', runId: event.data.runId, message: error instanceof Error ? error.message : String(error) });
  }
};
