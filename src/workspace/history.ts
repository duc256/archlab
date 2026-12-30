import { differingPaths, jsonEqual } from '../domain/equality.ts';
import type { Experiment } from '../domain/types.ts';
import type { Canvas } from './canvas.ts';
import { activeScenario, reduceWorkspace, type Workspace, type WorkspaceAction } from './model.ts';

/** Undo for architecture edits: the canvas and the architecture settings. Kept in memory only. */
interface Snapshot {
  readonly scenarioId: string;
  readonly canvas: Canvas;
  readonly architecture: Experiment['architecture'];
  /** Edits in a row with the same group, such as one drag, are undone together. */
  readonly group: string | null;
}
export interface History {
  readonly workspace: Workspace;
  readonly past: readonly Snapshot[];
  readonly future: readonly Snapshot[];
}
export type HistoryAction =
  | (WorkspaceAction & { readonly group?: string })
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  /** Ends a group, so that the next edit can be undone on its own. */
  | { readonly type: 'end-group' };

export const MAX_UNDO = 50;

export const createHistory = (workspace: Workspace): History => ({ workspace, past: [], future: [] });

const snapshot = (workspace: Workspace, group: string | null): Snapshot => {
  const { id, canvas, experiment } = activeScenario(workspace);
  return { scenarioId: id, canvas, architecture: experiment.architecture, group };
};
const lastOf = (list: readonly Snapshot[], scenarioId: string): number => list.findLastIndex((s) => s.scenarioId === scenarioId);
export const canUndo = ({ workspace, past }: History): boolean => lastOf(past, activeScenario(workspace).id) >= 0;
export const canRedo = ({ workspace, future }: History): boolean => lastOf(future, activeScenario(workspace).id) >= 0;

/** Moves the newest snapshot of the active scenario from one list into the workspace, and the present into the other. */
function restore(workspace: Workspace, from: readonly Snapshot[], to: readonly Snapshot[]) {
  const { id } = activeScenario(workspace);
  const index = lastOf(from, id);
  const saved = from[index];
  if (saved === undefined) return null;
  return {
    workspace: {
      ...workspace,
      scenarios: workspace.scenarios.map((s) =>
        s.id === id ? { ...s, canvas: saved.canvas, experiment: { ...s.experiment, architecture: saved.architecture } } : s),
    },
    from: from.filter((_, i) => i !== index),
    to: [...to, snapshot(workspace, null)].slice(-MAX_UNDO),
  };
}

/** Typing into one field is one edit. Each press of the replica buttons is its own. */
function fieldGroup(before: Snapshot, after: Snapshot): string | null {
  const changed = differingPaths(before.architecture, after.architecture);
  return changed.length === 1 && changed[0] !== 'application.replicas' ? `field:${changed[0] ?? ''}` : null;
}

export function reduceHistory(history: History, action: HistoryAction): History {
  const { workspace, past, future } = history;
  if (action.type === 'undo') {
    const done = restore(workspace, past, future);
    return done === null ? history : { workspace: done.workspace, past: done.from, future: done.to };
  }
  if (action.type === 'redo') {
    const done = restore(workspace, future, past);
    return done === null ? history : { workspace: done.workspace, past: done.to, future: done.from };
  }
  const endGroup = (): readonly Snapshot[] => past.map((s, i) => (i === past.length - 1 && s.group !== null ? { ...s, group: null } : s));
  if (action.type === 'end-group') return past.at(-1)?.group == null ? history : { ...history, past: endGroup() };

  const next = reduceWorkspace(workspace, action);
  if (next === workspace) return history;
  if (action.type === 'remove-scenario') {
    const keep = (s: Snapshot): boolean => s.scenarioId !== action.id;
    return { workspace: next, past: past.filter(keep), future: future.filter(keep) };
  }
  if (action.type !== 'edit-canvas' && action.type !== 'set-experiment') return { ...history, workspace: next, past: endGroup() };

  const before = snapshot(workspace, null);
  const after = snapshot(next, null);
  if (jsonEqual(before.canvas, after.canvas) && jsonEqual(before.architecture, after.architecture)) return { ...history, workspace: next };
  const group = action.group ?? (action.type === 'set-experiment' ? fieldGroup(before, after) : null);
  const last = past.at(-1);
  const joins = group !== null && last?.group === group && last.scenarioId === before.scenarioId;
  return {
    workspace: next,
    past: joins ? past : [...past, { ...before, group }].slice(-MAX_UNDO),
    future: future.filter((s) => s.scenarioId !== before.scenarioId),
  };
}
