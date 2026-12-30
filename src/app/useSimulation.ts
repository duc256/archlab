import { useState } from 'react';
import type { Diagnostics } from '../engine/report.ts';
import type { Progress } from '../engine/simulation.ts';
import type { RunOutcome, SimulationClient } from '../worker/client.ts';
import type { Run, Scenario } from '../workspace/model.ts';

export type SimulationState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'running'; readonly name: string; readonly progress: Progress | null }
  | { readonly phase: 'completed'; readonly name: string; readonly wallMs: number }
  | { readonly phase: 'cancelled'; readonly name: string }
  | { readonly phase: 'failed'; readonly name: string; readonly wallMs: number; readonly reason: string };

function endState(name: string, { kind, result, wallMs }: RunOutcome): SimulationState {
  if (result.status === 'completed') return { phase: 'completed', name, wallMs };
  if (kind === 'cancelled') return { phase: 'cancelled', name };
  return { phase: 'failed', name, wallMs, reason: result.warnings[0] ?? 'Unknown reason.' };
}

/** Runs a scenario from an immutable snapshot, so editing during a run cannot affect it. */
export function useSimulation(
  client: SimulationClient,
  onCompleted: (run: Omit<Run, 'number'>, diagnostics: Diagnostics | null) => void,
): { state: SimulationState; start: (scenario: Scenario) => Promise<void>; cancel: () => void; dismiss: () => void } {
  const [state, setState] = useState<SimulationState>({ phase: 'idle' });

  const start = async (scenario: Scenario): Promise<void> => {
    const { experiment, profile } = scenario;
    const { name } = experiment;
    const runId = `predicted-${crypto.randomUUID()}`;
    setState({ phase: 'running', name, progress: null });
    const outcome = await client.run({ runId, experiment, profile, trace: true }, (progress) => {
      setState({ phase: 'running', name, progress });
    });
    setState(endState(name, outcome));
    if (outcome.result.status === 'completed') {
      onCompleted(
        {
          id: runId, scenarioId: scenario.id, completedAt: new Date().toISOString(),
          wallMs: outcome.wallMs, result: outcome.result,
        },
        outcome.diagnostics,
      );
    }
  };

  return {
    state,
    start,
    cancel: () => {
      client.cancel();
    },
    dismiss: () => {
      setState({ phase: 'idle' });
    },
  };
}
