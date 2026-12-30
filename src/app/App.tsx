import { Fragment, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { CircleAlert, CircleCheck, CircleDot, CircleHelp, CircleSlash, LoaderCircle, Play, Square, X } from 'lucide-react';
import { hostPolicyWarnings } from '../domain/hostPolicy.ts';
import { jsonEqual } from '../domain/equality.ts';
import type { Experiment, ModelProfile } from '../domain/types.ts';
import { parseExperiment, parseResult, validateExperiment, validateProfile } from '../domain/validate.ts';
import type { Diagnostics } from '../engine/report.ts';
import type { SimulationClient } from '../worker/client.ts';
import { addNode, canvasIssues } from '../workspace/canvas.ts';
import { canRedo, canUndo, createHistory, reduceHistory } from '../workspace/history.ts';
import { bottleneckName } from '../workspace/resources.ts';
import { archlabComponents, fitsWorkspaceFile, parseWorkspace, serializeWorkspace, WORKSPACE_FORMAT } from '../workspace/file.ts';
import {
  activeScenario, createScenario, MAX_RUNS, MAX_SCENARIOS, mergeBlocked, runMatches, runToDrop,
  uniqueName, type Run, type Scenario,
} from '../workspace/model.ts';
import { buildPlayback } from '../workspace/playback.ts';
import { ArchitectureCanvas, type CanvasSelection } from './ArchitectureCanvas.tsx';
import { ArchitectureList } from './ArchitectureList.tsx';
import { Brand } from './Brand.tsx';
import { CompareView, type Imported } from './CompareView.tsx';
import { AboutDialog, ExamplesDialog, JsonDialog } from './dialogs.tsx';
import { setPath } from './fields.ts';
import { download, fileName, formatNumber, toJson } from './format.ts';
import { Guide } from './Guide.tsx';
import { guideWasClosed, nextStep, rememberGuideClosed, type GuideEvent } from './guide.ts';
import { Inspector, type InspectorTab } from './Inspector.tsx';
import { KindTag, Metric, Verdict } from './Metrics.tsx';
import { PlaybackPanel } from './PlaybackPanel.tsx';
import { PlaybackClock } from './playbackClock.ts';
import { GUIDED_PRESET, ILLUSTRATIVE_PROFILE, type Preset } from './presets.ts';
import { ResultsView, type Staleness } from './ResultsView.tsx';
import { Sidebar } from './Sidebar.tsx';
import { useAutosave, type InitialWorkspace, type SaveStatus } from './storage.ts';
import { useNarrow } from './useNarrow.ts';
import { useSimulation, type SimulationState } from './useSimulation.ts';

/** Traces are large, so only the most recent ones are kept, and only in memory. */
const KEPT_DIAGNOSTICS = 5;

type View = 'design' | 'results' | 'compare';
const VIEWS: readonly (readonly [View, string])[] = [['design', 'Design'], ['results', 'Results'], ['compare', 'Compare']];

interface Notice {
  readonly tone: 'info' | 'error';
  readonly text: string;
}

const SAVE_TEXT: Readonly<Record<SaveStatus, string>> = {
  saved: 'Saved in this browser',
  saving: 'Saving…',
  invalid: 'Not saved until problems are fixed',
  conflict: 'Not saving: changed in another tab',
  failed: 'Could not save. Export the workspace to keep it.',
};

function useInputErrors(experiment: Experiment, profile: ModelProfile): readonly string[] {
  return useMemo(
    () => [validateExperiment(experiment), validateProfile(profile)].flatMap((c) => (c.ok ? [] : c.errors)),
    [experiment, profile],
  );
}

/** One playback clock per run, or null when the run's trace is gone. */
function usePlaybackClock(run: Run | null, diagnostics: Diagnostics | null): PlaybackClock | null {
  return useMemo(() => {
    if (run === null || diagnostics === null) return null;
    return new PlaybackClock(buildPlayback(diagnostics, archlabComponents(run.result)?.run.virtual_end_us ?? 0));
  }, [run, diagnostics]);
}

interface AppProps {
  readonly client: SimulationClient;
  readonly initial: InitialWorkspace;
}

export function App({ client, initial }: AppProps) {
  const [history, dispatch] = useReducer(reduceHistory, initial.workspace, createHistory);
  const { workspace } = history;
  const [diagnostics, setDiagnostics] = useState<readonly (readonly [string, Diagnostics])[]>([]);
  const [view, setView] = useState<View>('design');
  const [tab, setTab] = useState<InspectorTab>('component');
  const [selection, setSelection] = useState<CanvasSelection | null>(null);
  const [shownRunId, setShownRunId] = useState<string | null>(initial.workspace.runs.findLast((r) => r.scenarioId === initial.workspace.activeId)?.id ?? null);
  const [picks, setPicks] = useState<{ a: string | null; b: string | null }>({ a: null, b: null });
  const [imported, setImported] = useState<Imported>({ report: null, errors: [] });
  const [dialog, setDialog] = useState<'examples' | 'json' | 'about' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(
    initial.problem === null ? null : { tone: 'error', text: initial.problem },
  );
  const [guideStep, setGuideStep] = useState<number | null>(initial.firstVisit && !guideWasClosed() ? 0 : null);
  const narrow = useNarrow();
  const { status: saveStatus, keepThisTab } = useAutosave(workspace);

  const scenario = activeScenario(workspace);
  const { experiment, profile, canvas } = scenario;
  const guide = (event: GuideEvent | 'next'): void => { setGuideStep((step) => nextStep(step, event)); };
  const problem = (text: string): void => { setNotice({ tone: 'error', text }); };

  // A run finishes long after it was started, so its callback needs the workspace as it is by then.
  const latestWorkspace = useRef(workspace);
  useEffect(() => {
    latestWorkspace.current = workspace;
  }, [workspace]);
  const simulation = useSimulation(client, (run, detail) => {
    const now = latestWorkspace.current;
    const dropped = runToDrop(now);
    dispatch({ type: 'add-run', run });
    guide('completed');
    if (now.activeId === run.scenarioId) {
      setShownRunId(run.id);
      setPicks((p) => ({ ...p, b: null }));
    }
    if (detail !== null) setDiagnostics((d) => [[run.id, detail] as const, ...d].slice(0, KEPT_DIAGNOSTICS));
    if (dropped !== null) {
      setNotice({ tone: 'info', text: `Only ${MAX_RUNS} runs are kept, so run ${dropped.number} was removed.` });
    }
  });

  const inputErrors = useInputErrors(experiment, profile);
  const complete = canvasIssues(canvas).length === 0;
  const runnable = inputErrors.length === 0 && complete;
  const running = simulation.state.phase === 'running';
  const advisories = inputErrors.length === 0 ? hostPolicyWarnings(experiment) : [];

  const shown = workspace.runs.find((r) => r.id === shownRunId) ?? null;
  const shownDetail = diagnostics.find(([id]) => id === shown?.id)?.[1] ?? null;
  const staleness: Staleness =
    shown === null || runMatches(shown, scenario) ? null : shown.scenarioId === scenario.id ? 'edited' : 'other-scenario';
  // A replay needs every component of the run to be on the canvas.
  const current = shown !== null && staleness === null && complete ? shown : null;
  const currentParts = current === null ? null : archlabComponents(current.result);
  const clock = usePlaybackClock(shown, shownDetail);

  const latest = (scenarioId: string): Run | null => workspace.runs.findLast((r) => r.scenarioId === scenarioId) ?? null;
  const open = (next: Scenario): void => {
    setSelection(null);
    setShownRunId(latest(next.id)?.id ?? null);
  };
  const add = (next: Scenario): void => {
    if (workspace.scenarios.length >= MAX_SCENARIOS) {
      problem(`A workspace holds at most ${MAX_SCENARIOS} scenarios. Delete one first.`);
      return;
    }
    dispatch({ type: 'add-scenario', scenario: next });
    open(next);
    setView('design');
  };
  const openExample = (preset: Preset): void => {
    add(createScenario(crypto.randomUUID(), preset.experiment, ILLUSTRATIVE_PROFILE));
    guide('opened');
  };
  const show = (next: View): void => {
    setView(next);
    if (next === 'compare') guide('compared');
  };
  const editArchitecture = (next: Experiment): void => {
    dispatch({ type: 'set-experiment', experiment: next });
    if (!jsonEqual(next.architecture, experiment.architecture)) guide('edited');
  };
  const start = (): void => {
    if (runnable && !running) void simulation.start(scenario);
  };
  const undo = canUndo(history) ? () => { dispatch({ type: 'undo' }); } : null;
  const redo = canRedo(history) ? () => { dispatch({ type: 'redo' }); } : null;
  useUndoKeys(view === 'design' && dialog === null, undo, redo);
  // For buttons that disappear when used, so that the keyboard does not lose its place.
  const header = useRef<HTMLElement>(null);
  const focusRunButton = (): void => { header.current?.querySelector<HTMLElement>('.run-control')?.focus(); };

  const openFile = (text: string, name: string): void => {
    // Decide by content: a workspace names its format, anything else must be an experiment.
    const looksLikeWorkspace = text.slice(0, 200).includes(`"${WORKSPACE_FORMAT}"`);
    if (!looksLikeWorkspace) {
      const parsed = parseExperiment(text);
      if (parsed.ok) {
        add(createScenario(crypto.randomUUID(), parsed.value, ILLUSTRATIVE_PROFILE));
        guide('opened');
      } else problem(`${name} was not opened. ${parsed.errors[0] ?? ''}`);
      return;
    }
    const parsed = parseWorkspace(text);
    const blocked = parsed.ok ? mergeBlocked(workspace, parsed.value) : (parsed.errors[0] ?? '');
    if (!parsed.ok || blocked !== null) {
      problem(`${name} was not opened. ${blocked ?? ''}`);
      return;
    }
    dispatch({ type: 'merge', imported: parsed.value, newId: () => crypto.randomUUID() });
    setSelection(null);
    setShownRunId(null);
    setView('design');
    setNotice({
      tone: 'info',
      text: `Added ${parsed.value.scenarios.length} scenarios and ${parsed.value.runs.length} runs from ${name}.`,
    });
  };

  const saveFile = (): void => {
    const text = serializeWorkspace(workspace);
    if (saveStatus === 'invalid') problem('Fix the highlighted values before exporting the workspace.');
    else if (!fitsWorkspaceFile(text)) problem('The workspace is larger than the 2 MiB file limit. Delete some scenarios first.');
    else download('archlab-workspace.json', text);
  };

  const baseline = workspace.runs.find((r) => r.id === workspace.baselineRunId) ?? null;
  const pick = (id: string | null): Run | null => workspace.runs.find((r) => r.id === id) ?? null;
  const runB = pick(picks.b) ?? shown ?? workspace.runs.at(-1) ?? null;
  const runA = pick(picks.a) ?? baseline ?? workspace.runs.findLast((r) => r.id !== runB?.id) ?? null;

  const runButton = (
    // It keeps its place and the keyboard focus while a run is going. Cancel is elsewhere, and the second half of a
    // double click is ignored, so double-clicking runs once.
    <button type="button" className="primary run-control" disabled={!runnable && !running} aria-disabled={running}
      onClick={(e) => { if (e.detail <= 1) start(); }}
      title={runnable || running ? undefined : 'Fix the problems shown in Design first'}>
      {running ? 'Running…' : <><Play aria-hidden size={15} /> <span>Run<span className="run-long"> simulation</span></span></>}
    </button>
  );
  const stage = (
    <div className="stage">
      <ReactFlowProvider key={scenario.id}>
        <ArchitectureCanvas
          canvas={canvas} experiment={experiment} experimentErrors={inputErrors}
          parts={currentParts} selection={selection}
          clock={current === null ? null : clock}
          onSelect={(next) => {
            setSelection(next);
            if (next === null) return;
            setTab('component');
            guide('selected');
          }}
          onEdit={(edit, group) => { dispatch({ type: 'edit-canvas', edit, ...(group === undefined ? {} : { group }) }); }}
          onEditEnd={() => { dispatch({ type: 'end-group' }); }}
          onUndo={undo} onRedo={redo}
          onRejected={problem}
        />
      </ReactFlowProvider>
      <ArchitectureList
        canvas={canvas} experiment={experiment} parts={currentParts}
        onPick={(id) => {
          setSelection({ type: 'node', id });
          setTab('component');
          guide('selected');
          document.getElementById('inspector-panel')?.focus();
        }}
      />
      {advisories.length > 0 && (
        <p className="hint strip" data-testid="host-policy">
          This can be simulated, but InfraForge would not run it as is. {advisories.join(' ')}
        </p>
      )}
      <RunSummary run={shown} staleness={staleness} running={running} onOpen={() => { show('results'); }} />
      {current !== null && shownDetail !== null && clock !== null && currentParts !== null && (
        <PlaybackPanel clock={clock} summary={shownDetail.trace_summary} attempts={currentParts.run.attempts} runNumber={current.number} />
      )}
    </div>
  );
  const sidebar = (
    <Sidebar
      scenarios={workspace.scenarios} active={scenario}
      onSelect={(id) => {
        const next = workspace.scenarios.find((s) => s.id === id);
        dispatch({ type: 'select-scenario', id });
        if (next !== undefined) open(next);
      }}
      onNew={() => { setDialog('examples'); }}
      onAbout={() => { setDialog('about'); }}
      onDuplicate={() => {
        const name = uniqueName(workspace, `${experiment.name.slice(0, 110)} copy`);
        add({ ...scenario, id: crypto.randomUUID(), experiment: setPath(experiment, 'name', name) });
      }}
      onRemove={() => {
        const next = workspace.scenarios.find((s) => s.id !== scenario.id);
        dispatch({ type: 'remove-scenario', id: scenario.id });
        if (next !== undefined) open(next);
      }}
      onAdd={(kind) => { dispatch({ type: 'edit-canvas', edit: (c) => addNode(c, kind) }); guide('edited'); }}
      onOpen={openFile} onError={problem} onSaveFile={saveFile}
      onExportExperiment={inputErrors.length > 0 ? null : () => { download(fileName(experiment.name, '.experiment.json'), toJson(experiment)); }}
    />
  );
  // The order in the page is the order on screen: the canvas comes first in the one-column layout.
  const panes: readonly (readonly [string, ReactNode])[] = narrow
    ? [['stage', stage], ['sidebar', sidebar]] : [['sidebar', sidebar], ['stage', stage]];

  return (
    <div className="app">
      <header className="app-head" ref={header}>
        <div className="topbar">
          <Brand />
          <input
            className="scenario-name" aria-label="Scenario name" title="Rename this scenario" value={experiment.name} maxLength={120}
            aria-invalid={experiment.name === ''}
            onChange={(e) => { dispatch({ type: 'set-experiment', experiment: setPath(experiment, 'name', e.target.value) }); }}
          />
          <nav aria-label="Views" className="views">
            {VIEWS.map(([id, label]) => (
              <button key={id} type="button" aria-current={view === id ? 'page' : undefined} onClick={() => { show(id); }}>{label}</button>
            ))}
          </nav>
          <span className="topbar-end">
            <button type="button" className="quiet guide-button" aria-expanded={guideStep !== null}
              onClick={() => { setGuideStep((step) => (step === null ? 0 : null)); }}>
              <CircleHelp aria-hidden size={16} /> <span className="guide-word">Guide</span>
            </button>
            {runButton}
          </span>
        </div>
        <RunStatus
          state={simulation.state} canRetry={runnable} onCancel={simulation.cancel}
          onRetry={() => { focusRunButton(); start(); }}
          onDismiss={() => { focusRunButton(); simulation.dismiss(); }}
          onLostFocus={focusRunButton}
        >
          <span className="save-status" data-testid="save-status">
            {SAVE_TEXT[saveStatus]}
            {saveStatus === 'conflict' && (
              <>
                <button type="button" onClick={() => { window.location.reload(); }}>Load the other version</button>
                <button type="button" onClick={keepThisTab}>Keep this one</button>
              </>
            )}
          </span>
        </RunStatus>
      </header>
      {notice !== null && (
        <div className={`banner banner-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'} data-testid="notice">
          <span>{notice.text}</span>
          {initial.unreadable !== null && notice.text === initial.problem && (
            <button type="button" onClick={() => { download('archlab-unreadable-workspace.txt', initial.unreadable ?? ''); }}>Download the old data</button>
          )}
          <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => { focusRunButton(); setNotice(null); }}><X aria-hidden size={16} /></button>
        </div>
      )}
      {guideStep !== null && (
        <Guide
          step={guideStep} users={experiment.workload.virtual_users} bottleneck={currentParts === null ? undefined : bottleneckName(currentParts)}
          onOpenExample={() => { openExample(GUIDED_PRESET); }}
          onOpenCompare={() => { show('compare'); }}
          onNext={() => {
            if (nextStep(guideStep, 'next') === null) { rememberGuideClosed(); focusRunButton(); }
            guide('next');
          }}
          onClose={() => { rememberGuideClosed(); focusRunButton(); setGuideStep(null); }}
        />
      )}
      <main>
        {view === 'design' && (
          <div className="design">
            {panes.map(([key, pane]) => <Fragment key={key}>{pane}</Fragment>)}
            <Inspector
              scenario={scenario} parts={currentParts} runNumber={current?.number ?? null} selection={selection} tab={tab} onTab={setTab} onSelect={setSelection}
              onExperiment={editArchitecture}
              onProfile={(next) => { dispatch({ type: 'set-profile', profile: next }); }}
              onCanvas={(edit) => { dispatch({ type: 'edit-canvas', edit }); guide('edited'); }}
              onEditJson={() => { setDialog('json'); }}
            />
          </div>
        )}
        {view === 'results' && (
          <ResultsView
            runs={workspace.runs} run={shown} diagnostics={shownDetail} staleness={staleness}
            isBaseline={shown !== null && shown.id === workspace.baselineRunId} runControl={runButton} running={running}
            onShow={setShownRunId}
            onBaseline={() => { if (shown !== null) dispatch({ type: 'set-baseline', runId: shown.id }); }}
          />
        )}
        {view === 'compare' && (
          <CompareView
            runs={workspace.runs} a={runA} b={runB} baselineRunId={workspace.baselineRunId} imported={imported}
            onPick={(side, id) => { setPicks((p) => ({ ...p, [side]: id })); }}
            onSwap={() => { setPicks({ a: runB?.id ?? null, b: runA?.id ?? null }); }}
            onImport={(text) => {
              const parsed = parseResult(text);
              setImported(parsed.ok ? { report: parsed.value, errors: [] } : { report: null, errors: parsed.errors });
            }}
            onImportError={(message) => { setImported({ report: null, errors: [message] }); }}
          />
        )}
      </main>
      {dialog === 'about' && <AboutDialog onClose={() => { setDialog(null); }} />}
      {dialog === 'examples' && (
        <ExamplesDialog
          onClose={() => { setDialog(null); }}
          onPick={(preset) => {
            setDialog(null);
            openExample(preset);
          }}
        />
      )}
      {dialog === 'json' && (
        <JsonDialog
          experiment={experiment} profile={profile} onClose={() => { setDialog(null); }}
          onApply={(nextExperiment, nextProfile) => {
            editArchitecture(nextExperiment);
            dispatch({ type: 'set-profile', profile: nextProfile });
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

/** Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y, except in text fields, which have their own undo. */
function useUndoKeys(enabled: boolean, undo: (() => void) | null, redo: (() => void) | null): void {
  useEffect(() => {
    if (!enabled) return;
    const press = (e: KeyboardEvent): void => {
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (key !== 'z' && key !== 'y')) return;
      if (e.target instanceof Element && e.target.closest('input:not([type=checkbox], [type=range]), textarea') !== null) return;
      e.preventDefault();
      (key === 'y' || e.shiftKey ? redo : undo)?.();
    };
    window.addEventListener('keydown', press);
    return () => {
      window.removeEventListener('keydown', press);
    };
  }, [enabled, undo, redo]);
}

const PHASE_ICONS = { idle: CircleDot, running: LoaderCircle, completed: CircleCheck, cancelled: CircleSlash, failed: CircleAlert } as const;

interface RunStatusProps {
  readonly state: SimulationState;
  readonly canRetry: boolean;
  readonly onCancel: () => void;
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
  /** Cancel had the keyboard focus and has just disappeared. */
  readonly onLostFocus: () => void;
  readonly children: ReactNode;
}

function RunStatus({ state, canRetry, onCancel, onRetry, onDismiss, onLostFocus, children }: RunStatusProps) {
  const progress = state.phase === 'running' ? state.progress : null;
  const percent = progress === null ? 0 : Math.min(100, (100 * progress.virtualUs) / Math.max(1, progress.horizonUs));
  const Icon = PHASE_ICONS[state.phase];
  const cancelHadFocus = useRef(false);
  const { phase } = state;
  useEffect(() => {
    if (phase !== 'running' && cancelHadFocus.current) {
      cancelHadFocus.current = false;
      if (document.activeElement === document.body) onLostFocus();
    }
  }, [phase, onLostFocus]);
  return (
    <div className={`run-status run-${phase}`}>
      <Icon aria-hidden size={15} className="phase-icon" />
      <span role="status" data-testid="status">
        {phase === 'idle' && (canRetry ? 'Ready to run.' : 'Fix the problems shown in Design before running.')}
        {state.phase === 'running' && `Running ${state.name}…`}
        {state.phase === 'completed' && `Completed ${state.name} in ${formatNumber(state.wallMs, 'ms', 0)}.`}
        {state.phase === 'cancelled' && `Cancelled ${state.name}. No prediction was produced, and earlier results are unchanged.`}
        {state.phase === 'failed' && `Failed after ${formatNumber(state.wallMs, 'ms', 0)}. ${state.reason}`}
      </span>
      {phase === 'running' && (
        <>
          {/* Before the parts that change, so that it stays still while someone aims at it. */}
          <button type="button" className="stop" onClick={onCancel}
            onFocus={() => { cancelHadFocus.current = true; }}
            onBlur={(e) => { cancelHadFocus.current = e.relatedTarget === null; }}>
            <Square aria-hidden size={13} /> Cancel
          </button>
          <progress aria-label="Virtual time simulated" max={100} value={percent} />
          {progress !== null && <span className="muted run-counts">{formatNumber(progress.events)} events, {formatNumber(progress.attempts)} requests</span>}
        </>
      )}
      {(phase === 'failed' || phase === 'cancelled') && (
        <>
          <button type="button" disabled={!canRetry} onClick={onRetry}>Run again</button>
          <button type="button" className="icon-button" aria-label="Dismiss status" onClick={onDismiss}><X aria-hidden size={16} /></button>
        </>
      )}
      {children}
    </div>
  );
}

interface RunSummaryProps {
  readonly run: Run | null;
  readonly staleness: Staleness;
  readonly running: boolean;
  readonly onOpen: () => void;
}

function RunSummary({ run, staleness, running, onOpen }: RunSummaryProps) {
  const metrics = run?.result.metrics;
  const parts = run === null ? null : archlabComponents(run.result);
  if (run === null || metrics === null || metrics === undefined || parts === null) {
    return (
      <p className="strip hint">
        {running ? 'Simulating. Predicted performance appears here when the run completes.'
          : 'No run yet. Run the simulation to see predicted performance and replay sampled requests.'}
      </p>
    );
  }
  return (
    <div className={staleness === null ? 'strip summary' : 'strip summary is-stale'} data-testid="summary">
      <div className="summary-head">
        <span className="summary-run">Run {run.number}: <KindTag kind="predicted" /></span>
        <Verdict met={run.result.evaluation === 'pass'} />
      </div>
      <Metric label="Throughput" value={metrics.successful_throughput_rps} unit="requests/s" digits={1} />
      <Metric label="p95 latency" value={metrics.p95_latency_ms} unit="ms" digits={2} />
      <Metric label="Error rate" value={metrics.error_rate_percent} unit="%" digits={2} />
      <div className="metric metric-text">
        <span className="metric-label">Likely bottleneck</span>
        <span className="metric-value">{bottleneckName(parts) ?? 'None found'}</span>
      </div>
      {staleness !== null && <span className="stale-tag" data-testid="summary-stale">{staleness === 'edited' ? 'Inputs changed since this run. Run again to replay it.' : 'From another scenario.'}</span>}
      <button type="button" className="quiet" onClick={onOpen}>Open results</button>
    </div>
  );
}
