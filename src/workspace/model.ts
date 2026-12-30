import { jsonEqual } from '../domain/equality.ts';
import type { Experiment, ModelProfile, SharedResult } from '../domain/types.ts';
import { autoLayout, replicas, withReplicas, type Canvas } from './canvas.ts';

/** A named, editable experiment. Its name is the experiment's own display name. */
export interface Scenario {
  readonly id: string;
  readonly experiment: Experiment;
  readonly profile: ModelProfile;
  readonly canvas: Canvas;
}

/** A completed prediction. The result embeds the exact inputs it was computed from. */
export interface Run {
  readonly id: string;
  readonly number: number;
  readonly scenarioId: string;
  readonly completedAt: string;
  readonly wallMs: number;
  readonly result: SharedResult;
}

export interface Workspace {
  /** Never empty. */
  readonly scenarios: readonly Scenario[];
  readonly activeId: string;
  /** Oldest first. */
  readonly runs: readonly Run[];
  readonly baselineRunId: string | null;
  readonly nextRunNumber: number;
}

export const MAX_SCENARIOS = 60;
export const MAX_RUNS = 60;

export function createScenario(id: string, experiment: Experiment, profile: ModelProfile): Scenario {
  return { id, experiment, profile, canvas: autoLayout(experiment.architecture.application.replicas) };
}

export function createWorkspace(scenario: Scenario): Workspace {
  return { scenarios: [scenario], activeId: scenario.id, runs: [], baselineRunId: null, nextRunNumber: 1 };
}

export function activeScenario(workspace: Workspace): Scenario {
  const scenario = workspace.scenarios.find((s) => s.id === workspace.activeId) ?? workspace.scenarios[0];
  if (scenario === undefined) throw new Error('A workspace always has a scenario');
  return scenario;
}

export function withReplicaCount(experiment: Experiment, count: number): Experiment {
  const { architecture } = experiment;
  return {
    ...experiment,
    architecture: { ...architecture, application: { ...architecture.application, replicas: count } },
  };
}

/** True when a run was computed from exactly these inputs (the display name does not matter). */
export function runMatches(run: Run, scenario: Scenario): boolean {
  return (
    jsonEqual({ ...run.result.experiment, name: '' }, { ...scenario.experiment, name: '' }) &&
    jsonEqual(run.result.provenance.model_profile, scenario.profile)
  );
}

/** `base`, or `base (2)`, `base (3)`... if taken. Stays within the contract's 120 characters. */
export function uniqueName(workspace: Workspace, base: string): string {
  const taken = new Set(workspace.scenarios.map((s) => s.experiment.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i += 1) {
    const suffix = ` (${i})`;
    const name = Array.from(base).slice(0, 120 - suffix.length).join('') + suffix;
    if (!taken.has(name)) return name;
  }
}

export type WorkspaceAction =
  | { readonly type: 'replace'; readonly workspace: Workspace }
  | { readonly type: 'add-scenario'; readonly scenario: Scenario }
  | { readonly type: 'select-scenario'; readonly id: string }
  | { readonly type: 'remove-scenario'; readonly id: string }
  | { readonly type: 'set-experiment'; readonly experiment: Experiment }
  | { readonly type: 'set-profile'; readonly profile: ModelProfile }
  | { readonly type: 'edit-canvas'; readonly edit: (canvas: Canvas) => Canvas }
  | { readonly type: 'add-run'; readonly run: Omit<Run, 'number'> }
  | { readonly type: 'set-baseline'; readonly runId: string | null }
  | { readonly type: 'merge'; readonly imported: Workspace; readonly newId: () => string };

function updateActive(workspace: Workspace, update: (scenario: Scenario) => Scenario): Workspace {
  const id = activeScenario(workspace).id;
  return { ...workspace, scenarios: workspace.scenarios.map((s) => (s.id === id ? update(s) : s)) };
}

export function reduceWorkspace(workspace: Workspace, action: WorkspaceAction): Workspace {
  switch (action.type) {
    case 'replace':
      return action.workspace;
    case 'add-scenario': {
      if (workspace.scenarios.length >= MAX_SCENARIOS) return workspace;
      const { scenario } = action;
      const name = uniqueName(workspace, scenario.experiment.name);
      return {
        ...workspace,
        scenarios: [...workspace.scenarios, { ...scenario, experiment: { ...scenario.experiment, name } }],
        activeId: scenario.id,
      };
    }
    case 'select-scenario':
      return workspace.scenarios.some((s) => s.id === action.id) ? { ...workspace, activeId: action.id } : workspace;
    case 'remove-scenario': {
      const scenarios = workspace.scenarios.filter((s) => s.id !== action.id);
      const [first] = scenarios;
      if (first === undefined) return workspace;
      return { ...workspace, scenarios, activeId: workspace.activeId === action.id ? first.id : workspace.activeId };
    }
    case 'set-experiment':
      return updateActive(workspace, (s) => {
        const count = action.experiment.architecture.application.replicas;
        const supported = Number.isInteger(count) && count >= 1 && count <= 6;
        const changed = count !== s.experiment.architecture.application.replicas;
        return {
          ...s,
          experiment: action.experiment,
          canvas: supported && changed ? withReplicas(s.canvas, count) : s.canvas,
        };
      });
    case 'set-profile':
      return updateActive(workspace, (s) => ({ ...s, profile: action.profile }));
    case 'edit-canvas':
      return updateActive(workspace, (s) => {
        const canvas = action.edit(s.canvas);
        const count = replicas(canvas).length;
        // With no replica the canvas is incomplete and blocks runs; the experiment keeps its last value.
        const experiment =
          count === 0 || count === s.experiment.architecture.application.replicas
            ? s.experiment
            : withReplicaCount(s.experiment, count);
        return { ...s, canvas, experiment };
      });
    case 'add-run': {
      const runs = [...workspace.runs, { ...action.run, number: workspace.nextRunNumber }];
      return {
        ...workspace,
        runs: runs.length > MAX_RUNS ? withoutOldest(runs, workspace.baselineRunId) : runs,
        nextRunNumber: workspace.nextRunNumber + 1,
      };
    }
    case 'set-baseline':
      return { ...workspace, baselineRunId: action.runId };
    case 'merge':
      return merge(workspace, action.imported, action.newId);
  }
}

/** The run that adding one more would push out, if any. The baseline is never pushed out. */
export function runToDrop(workspace: Workspace): Run | null {
  if (workspace.runs.length < MAX_RUNS) return null;
  return workspace.runs.find((r) => r.id !== workspace.baselineRunId) ?? null;
}

function withoutOldest(runs: readonly Run[], baselineRunId: string | null): readonly Run[] {
  const index = runs.findIndex((r) => r.id !== baselineRunId);
  return runs.filter((_, i) => i !== index);
}

/** Why importing would not fit, or null. */
export function mergeBlocked(workspace: Workspace, imported: Workspace): string | null {
  const scenarios = workspace.scenarios.length + imported.scenarios.length;
  const runs = workspace.runs.length + imported.runs.length;
  if (scenarios > MAX_SCENARIOS) return `That would make ${scenarios} scenarios; the limit is ${MAX_SCENARIOS}.`;
  if (runs > MAX_RUNS) return `That would make ${runs} saved runs; the limit is ${MAX_RUNS}.`;
  return null;
}

/** Adds everything from `imported` under new IDs. Existing work is never replaced. */
function merge(workspace: Workspace, imported: Workspace, newId: () => string): Workspace {
  if (mergeBlocked(workspace, imported) !== null) return workspace;
  let next = workspace;
  const scenarioIds = new Map<string, string>();
  for (const scenario of imported.scenarios) {
    const id = newId();
    scenarioIds.set(scenario.id, id);
    next = reduceWorkspace(next, { type: 'add-scenario', scenario: { ...scenario, id } });
  }
  let baselineRunId = workspace.baselineRunId;
  for (const run of imported.runs) {
    const id = newId();
    if (run.id === imported.baselineRunId) baselineRunId ??= id;
    next = reduceWorkspace(next, {
      type: 'add-run',
      run: { ...run, id, scenarioId: scenarioIds.get(run.scenarioId) ?? newId() },
    });
  }
  return { ...next, baselineRunId, activeId: scenarioIds.get(imported.activeId) ?? next.activeId };
}
