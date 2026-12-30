import { useEffect, useRef, useState } from 'react';
import { parseWorkspace, serializeWorkspace } from '../workspace/file.ts';
import { createScenario, createWorkspace, type Workspace } from '../workspace/model.ts';
import { validateExperiment, validateProfile } from '../domain/validate.ts';
import { INTRO_PRESETS, ILLUSTRATIVE_PROFILE } from './presets.ts';

const KEY = 'archlab.workspace';
const UNREADABLE_KEY = 'archlab.workspace.unreadable';
const SAVE_DELAY_MS = 300;

export interface InitialWorkspace {
  readonly workspace: Workspace;
  readonly problem: string | null;
  /** Saved text that could not be read. It is kept so the user can download it. */
  readonly unreadable: string | null;
  /** True when this browser has no saved work yet. */
  readonly firstVisit: boolean;
}

function freshWorkspace(): Workspace {
  const preset = INTRO_PRESETS.find((p) => p.id === 'baseline');
  if (preset === undefined) throw new Error('Missing baseline example');
  return createWorkspace(createScenario(crypto.randomUUID(), preset.experiment, ILLUSTRATIVE_PROFILE));
}

/** Copies unreadable data aside. False if the browser has no room for the copy. */
function keepUnreadable(text: string): boolean {
  try {
    localStorage.setItem(UNREADABLE_KEY, text);
    return true;
  } catch {
    return false;
  }
}

/** The saved workspace exactly as stored, or null if there is none or storage is not available. */
export function savedText(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function loadWorkspace(): InitialWorkspace {
  let text: string | null = null;
  try {
    text = localStorage.getItem(KEY);
    if (text === null) return { workspace: freshWorkspace(), problem: null, unreadable: null, firstVisit: true };
    const parsed = parseWorkspace(text);
    if (parsed.ok) return { workspace: parsed.value, problem: null, unreadable: null, firstVisit: false };
    return {
      workspace: freshWorkspace(),
      problem: `The workspace saved in this browser could not be read, so a new one was started. ${keepUnreadable(text) ? '' : 'Download the old data before you change anything, because it will be replaced. '}${parsed.errors[0] ?? ''}`,
      unreadable: text,
      firstVisit: false,
    };
  } catch (error) {
    return {
      workspace: freshWorkspace(),
      problem: `This browser's storage is not available, so work is not saved automatically. ${String(error)}`,
      unreadable: text,
      firstVisit: false,
    };
  }
}

export type SaveStatus = 'saved' | 'saving' | 'invalid' | 'conflict' | 'failed';

/**
 * Autosaves the workspace. Saving pauses while a value is invalid, because an invalid file could not
 * be reopened, and when another tab saves, because one of the two would silently lose work.
 */
export function useAutosave(workspace: Workspace): { status: SaveStatus; keepThisTab: () => void } {
  const [conflict, setConflict] = useState(false);
  const [result, setResult] = useState<{ workspace: Workspace; ok: boolean } | null>(null);
  const [initial] = useState(workspace);
  const savable = workspace.scenarios.every((s) => validateExperiment(s.experiment).ok && validateProfile(s.profile).ok);
  const pending = useRef<Workspace | null>(null);

  useEffect(() => {
    const flush = (): void => {
      const next = pending.current;
      if (next === null) return;
      pending.current = null;
      let ok = true;
      try {
        localStorage.setItem(KEY, serializeWorkspace(next));
      } catch {
        ok = false;
      }
      setResult({ workspace: next, ok });
    };
    pending.current = savable && !conflict && workspace !== initial ? workspace : null;
    const timer = setTimeout(flush, SAVE_DELAY_MS);
    window.addEventListener('pagehide', flush);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
    };
  }, [workspace, savable, conflict, initial]);

  useEffect(() => {
    const changed = (e: StorageEvent): void => {
      if (e.key === KEY) setConflict(true);
    };
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('storage', changed);
    };
  }, []);

  let status: SaveStatus = 'saving';
  if (conflict) status = 'conflict';
  else if (!savable) status = 'invalid';
  else if (workspace === initial) status = 'saved';
  else if (result?.workspace === workspace) status = result.ok ? 'saved' : 'failed';
  return {
    status,
    keepThisTab: () => {
      setConflict(false);
    },
  };
}
