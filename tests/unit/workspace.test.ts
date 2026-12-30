import { describe, expect, it } from 'vitest';
import { compareRuns } from '../../src/domain/runComparison.ts';
import type { SharedResult } from '../../src/domain/types.ts';
import { predict } from '../../src/engine/report.ts';
import {
  addBlocked, addNode, applyFix, autoLayout, canvasIssues, connect, connectBlocked, disconnect, moveNode, removeNodes,
  replicas, withReplicas,
} from '../../src/workspace/canvas.ts';
import { archlabComponents, parseWorkspace, serializeWorkspace } from '../../src/workspace/file.ts';
import {
  activeScenario, createScenario, createWorkspace, MAX_RUNS, MAX_SCENARIOS, mergeBlocked, reduceWorkspace, runMatches, runToDrop,
  uniqueName, type Run, type Workspace,
} from '../../src/workspace/model.ts';
import { illustrative, loadExperiment, read, testRandom } from './helpers.ts';

const baseline = loadExperiment('examples/baseline.json');
const three = loadExperiment('examples/three-replicas.json');
const profile = illustrative();
const smokeResult = predict('smoke', loadExperiment('examples/smoke.json'), profile).result;
const newRun = (id: string, result: SharedResult = smokeResult, scenarioId = 'a'): Omit<Run, 'number'> => ({
  id, scenarioId, completedAt: '2026-12-29T22:00:00.000Z', wallMs: 5, result });
const start = (): Workspace => createWorkspace(createScenario('a', baseline, profile));

describe('canvas', () => {
  it.each([1, 2, 3, 4, 5, 6])('lays out %i replicas without problems or overlap', (n) => {
    const canvas = autoLayout(n);
    expect(canvasIssues(canvas)).toEqual([]);
    expect(canvas.links).toHaveLength(1 + 2 * n);
    expect(new Set(canvas.nodes.map((c) => `${c.x},${c.y}`)).size).toBe(3 + n);
  });
  it('allows only the supported links', () => {
    const canvas = { ...autoLayout(2), links: [] };
    const ids = canvas.nodes.map((n) => n.id);
    const allowed = ids.flatMap((s) => ids.filter((t) => connectBlocked(canvas, s, t) === null).map((t) => `${s}>${t}`));
    expect(allowed.sort()).toEqual(['api-1>db', 'api-2>db', 'balancer>api-1', 'balancer>api-2', 'traffic>balancer']);
    expect(connectBlocked(canvas, 'traffic', 'db')).toMatch(/cannot send requests/);
    expect(connect(canvas, 'traffic', 'db')).toBe(canvas);
    expect(connectBlocked(autoLayout(1), 'traffic', 'balancer')).toMatch(/already/);
    expect(connectBlocked(canvas, 'traffic', 'nowhere')).not.toBeNull();
  });
  it('limits how many of each component exist', () => {
    const canvas = autoLayout(6);
    for (const kind of ['traffic', 'balancer', 'api', 'database'] as const) {
      expect(addBlocked(canvas, kind)).not.toBeNull();
      expect(addNode(canvas, kind)).toBe(canvas);
    }
  });
  it('renumbers replicas after a removal and keeps their positions and links', () => {
    let canvas = moveNode(autoLayout(3), 'api-3', 700, 900);
    canvas = disconnect(canvas, [{ source: 'api-3', target: 'db' }]);
    canvas = removeNodes(canvas, ['api-2']);
    expect(replicas(canvas).map((n) => [n.id, n.x, n.y])).toEqual([['api-1', 512, 0], ['api-2', 700, 900]]);
    expect(canvasIssues(canvas).map((i) => i.message)).toEqual(['API replica 2 is not connected to PostgreSQL.']);
  });
  it('offers fixes that always lead back to a valid architecture', () => {
    const random = testRandom(3);
    for (let round = 0; round < 200; round += 1) {
      let canvas = autoLayout(1 + random(6));
      canvas = removeNodes(canvas, canvas.nodes.filter(() => random(3) === 0).map((n) => n.id));
      canvas = disconnect(canvas, canvas.links.filter(() => random(3) === 0));
      for (let i = 0; i < 40; i += 1) {
        const [issue] = canvasIssues(canvas);
        if (issue === undefined) break;
        canvas = applyFix(canvas, issue.fix);
      }
      expect(canvasIssues(canvas)).toEqual([]);
    }
  });
  it('adjusts replicas without moving other components', () => {
    const moved = moveNode(autoLayout(2), 'db', 1234, 56);
    const grown = withReplicas(moved, 5);
    expect(canvasIssues(grown)).toEqual([]);
    expect(grown.nodes.find((n) => n.id === 'db')).toMatchObject({ x: 1234, y: 56 });
    expect(replicas(withReplicas(grown, 1))).toHaveLength(1);
  });
});

describe('workspace', () => {
  it('keeps the experiment and canvas in step', () => {
    let w = reduceWorkspace(start(), { type: 'set-experiment', experiment: { ...three, name: 'x' } });
    expect(replicas(activeScenario(w).canvas)).toHaveLength(3);
    w = reduceWorkspace(w, { type: 'edit-canvas', edit: (c) => removeNodes(c, ['api-1']) });
    expect(activeScenario(w).experiment.architecture.application.replicas).toBe(2);
    w = reduceWorkspace(w, { type: 'edit-canvas', edit: (c) => removeNodes(c, ['api-1', 'api-2']) });
    expect(activeScenario(w).experiment.architecture.application.replicas).toBe(2);
    expect(canvasIssues(activeScenario(w).canvas)).not.toEqual([]);
  });
  it('detects changed inputs but ignores the name', () => {
    const scenario = createScenario('a', smokeResult.experiment, profile);
    const run = { ...newRun('r'), number: 1 };
    expect(runMatches(run, scenario)).toBe(true);
    expect(runMatches(run, { ...scenario, experiment: { ...scenario.experiment, name: 'renamed' } })).toBe(true);
    expect(runMatches(run, { ...scenario, canvas: moveNode(scenario.canvas, 'db', 1, 1) })).toBe(true);
    expect(runMatches(run, { ...scenario, profile: { ...profile, service_seed: 1 } })).toBe(false);
    expect(runMatches(run, { ...scenario, experiment: baseline })).toBe(false);
  });
  it('never drops the baseline run when the limit is reached', () => {
    let w = reduceWorkspace(start(), { type: 'add-run', run: newRun('first') });
    w = reduceWorkspace(w, { type: 'set-baseline', runId: 'first' });
    for (let i = 1; i < MAX_RUNS; i += 1) w = reduceWorkspace(w, { type: 'add-run', run: newRun(`r${i}`) });
    expect(runToDrop(w)?.id).toBe('r1');
    w = reduceWorkspace(w, { type: 'add-run', run: newRun('last') });
    expect(w.runs).toHaveLength(MAX_RUNS);
    expect([w.runs[0]?.id, w.runs[1]?.id, w.runs.at(-1)?.number]).toEqual(['first', 'r2', MAX_RUNS + 1]);
  });
  it('keeps at least one scenario and gives unique names', () => {
    let w = start();
    expect(reduceWorkspace(w, { type: 'remove-scenario', id: 'a' })).toBe(w);
    w = reduceWorkspace(w, { type: 'add-scenario', scenario: createScenario('b', baseline, profile) });
    expect(activeScenario(w).experiment.name).toBe('catalog-baseline (2)');
    expect(uniqueName(w, 'x'.repeat(120))).toHaveLength(120);
    w = reduceWorkspace(w, { type: 'remove-scenario', id: 'b' });
    expect(w.activeId).toBe('a');
  });
  it('merges without replacing anything', () => {
    let w = reduceWorkspace(start(), { type: 'add-run', run: newRun('r') });
    w = reduceWorkspace(w, { type: 'set-baseline', runId: 'r' });
    let n = 0;
    const merged = reduceWorkspace(w, { type: 'merge', imported: w, newId: () => `n${(n += 1)}` });
    expect(merged.scenarios.map((s) => s.experiment.name)).toEqual(['catalog-baseline', 'catalog-baseline (2)']);
    expect(merged.scenarios[0]).toBe(w.scenarios[0]);
    expect(merged.runs.map((r) => [r.number, r.scenarioId])).toEqual([[1, 'a'], [2, merged.activeId]]);
    expect(merged.baselineRunId).toBe('r');
    const full = { ...w, scenarios: Array.from({ length: MAX_SCENARIOS }, (_, i) => createScenario(`s${i}`, baseline, profile)) };
    expect(mergeBlocked(w, full)).toMatch(/limit/);
    expect(reduceWorkspace(w, { type: 'merge', imported: full, newId: () => 'x' })).toBe(w);
  });
});

describe('workspace file', () => {
  const full = (): Workspace => {
    let w = reduceWorkspace(start(), { type: 'add-scenario', scenario: createScenario('b', three, { ...profile, profile_id: 'mine' }) });
    w = reduceWorkspace(w, { type: 'edit-canvas', edit: (c) => disconnect(moveNode(c, 'db', 12.5, -7), [{ source: 'api-2', target: 'db' }]) });
    w = reduceWorkspace(w, { type: 'add-run', run: newRun('r') });
    return reduceWorkspace(w, { type: 'set-baseline', runId: 'r' });
  };
  it('round-trips scenarios, profiles, layout and runs exactly', () => {
    const w = full();
    expect(parseWorkspace(serializeWorkspace(w))).toEqual({ ok: true, value: w });
  });
  type Json = Record<string, never>;
  const broken = (change: (file: Json) => void) => {
    const file = JSON.parse(serializeWorkspace(full())) as Json;
    change(file);
    return parseWorkspace(JSON.stringify(file));
  };
  const set = (path: string, value: unknown) => (file: Json) => {
    const keys = path.split('.');
    const last = keys.pop() ?? '';
    const node = keys.reduce<Record<string, unknown>>((n, k) => n[k] as Record<string, unknown>, file);
    if (value === undefined) Reflect.deleteProperty(node, last);
    else node[last] = value;
  };
  it.each([
    ['format', 'other', /not an ArchLab workspace/], ['version', 2, /version 2 is not supported/], ['version', undefined, /missing/],
    ['extra', 1, /not a known field/], ['scenarios', [], /no scenarios/], ['active_scenario_id', 'zz', /does not match/],
    ['baseline_run_id', 'zz', /does not match/], ['next_run_number', 1, /higher/],
    ['scenarios.0.experiment.workload.virtual_users', 0, /virtual_users/], ['scenarios.0.model_profile.kind', 'x', /kind/],
    ['scenarios.0.id', 'b', /repeats an id/], ['scenarios.0.canvas.nodes.0.x', null, /must be a number/],
    ['scenarios.0.canvas.nodes.0.id', 'redis', /not a supported component/],
    ['scenarios.0.canvas.links.0.target', 'db', /cannot send requests/],
    ['scenarios.0.experiment.architecture.application.replicas', 2, /disagree/],
    ['runs.0.result.counts.attempted', 1, /attempted/], ['runs.0.result.components', {}, /resource data/],
    ['runs.0.result.components.archlab.resources.0.slots', 'x', /resource data/], ['runs.0.completed_at', '<b>', /UTC/],
  ])('rejects %s = %j', (path, value, message) => {
    const parsed = broken(set(path, value));
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? '' : parsed.errors.join()).toMatch(message);
  });
  it.each(['', '{', '[]', 'null', '{"format":"archlab-workspace","format":"archlab-workspace"}'])('rejects %j without throwing', (text) => {
    expect(parseWorkspace(text).ok).toBe(false);
  });
  it('does not treat measured or fixture reports as runs', () => {
    const measured = JSON.parse(read('examples/import/synthetic-measured.json')) as unknown;
    expect(broken(set('runs.0.result', measured)).ok).toBe(false);
    expect(archlabComponents(measured as SharedResult)).toBeNull();
  });
});

describe('comparison of runs', () => {
  const run = (experiment = baseline, p = profile) => predict('x', experiment, p).result;
  const a = run();
  it('credits the architecture only when nothing else changed', () => {
    const c = compareRuns(a, run(three));
    expect(c).toMatchObject({ architectureOnly: true, limits: [] });
    expect(c.differences).toEqual([{ group: 'architecture', path: 'architecture.application.replicas', a: 1, b: 3 }]);
    expect(c.deltas).toHaveLength(5);
    // The change is B - A, relative to A.
    const [throughput] = c.deltas;
    expect(throughput?.absolute).toBe((throughput?.predicted ?? 0) - (a.metrics?.successful_throughput_rps ?? 0));
  });
  it('explains what limits the comparison', () => {
    const busier = { ...three, workload: { ...three.workload, virtual_users: 50 } };
    const c = compareRuns(a, run(busier, { ...profile, service_seed: 9 }));
    expect(c.architectureOnly).toBe(false);
    expect(c.limits.join()).toMatch(/profiles differ.*workloads differ/);
    expect(c.deltas).toHaveLength(5);
  });
  it('flags differences the model ignores', () => {
    const { application } = baseline.architecture;
    const memory = { ...baseline, architecture: { ...baseline.architecture, application: { ...application, memory_mib: 1024 } } };
    const c = compareRuns(a, run(memory));
    expect(c.architectureOnly).toBe(false);
    expect(c.limits.join()).toMatch(/ignores.*memory_mib/);
    expect(c.deltas.every((d) => d.absolute === 0)).toBe(true);
  });
  it('leaves undefined changes undefined', () => {
    const c = compareRuns(run(loadExperiment('examples/10k-modeled-users.json')), a);
    expect(c.deltas.find((d) => d.metric === 'p95_latency_ms')).toMatchObject({ absolute: null, relativePercent: null });
    expect(c.deltas.find((d) => d.metric === 'successful_throughput_rps')?.relativePercent).toBeNull();
  });
  it('does not compare metrics across engine versions', () => {
    const other = { ...a, provenance: { ...a.provenance, engine_version: 'archlab-9' } };
    expect(compareRuns(a, other)).toMatchObject({ deltas: [], architectureOnly: false });
  });
});
