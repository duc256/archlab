import type { ArchlabComponents } from '../engine/report.ts';
import { MAX_INPUT_BYTES, parseStrictJson, StrictJsonError, utf8Length } from '../domain/strictJson.ts';
import type { SharedResult } from '../domain/types.ts';
import { validateExperiment, validateProfile, validateResult, type Validation } from '../domain/validate.ts';
import { canvasIssues, connectBlocked, replicas, type Canvas, type CanvasNode, type NodeKind } from './canvas.ts';
import { MAX_RUNS, MAX_SCENARIOS, type Run, type Scenario, type Workspace } from './model.ts';

/** Versioned workspace document, used both for browser storage and for files. */
export const WORKSPACE_FORMAT = 'archlab-workspace';
export const WORKSPACE_VERSION = 1;

export function serializeWorkspace(workspace: Workspace): string {
  const { scenarios, activeId, runs, baselineRunId, nextRunNumber } = workspace;
  return JSON.stringify({
    format: WORKSPACE_FORMAT,
    version: WORKSPACE_VERSION,
    active_scenario_id: activeId,
    baseline_run_id: baselineRunId,
    next_run_number: nextRunNumber,
    scenarios: scenarios.map(({ id, experiment, profile, canvas }) => ({ id, experiment, model_profile: profile, canvas })),
    runs: runs.map((r) => ({
      id: r.id, number: r.number, scenario_id: r.scenarioId, completed_at: r.completedAt, wall_ms: r.wallMs, result: r.result,
    })),
  });
}

/** Files are read back with the same size limit as any other input. */
export const fitsWorkspaceFile = (source: string): boolean => utf8Length(source) <= MAX_INPUT_BYTES;

class FileError extends Error {}

function fail(message: string): never {
  throw new FileError(message);
}
function unwrap<T>(where: string, checked: Validation<T>): T {
  return checked.ok ? checked.value : fail(`${where}: ${checked.errors.join('; ')}`);
}
function record(where: string, value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(`${where} must be an object`);
  const object = value as Record<string, unknown>;
  for (const key of keys) if (!Object.hasOwn(object, key)) fail(`${where}.${key} is missing`);
  for (const key of Object.keys(object)) if (!keys.includes(key)) fail(`${where}.${key} is not a known field`);
  return object;
}
function list(where: string, value: unknown, max: number): unknown[] {
  if (!Array.isArray(value)) fail(`${where} must be a list`);
  if (value.length > max) fail(`${where} has ${value.length} entries; the limit is ${max}`);
  return value as unknown[];
}
function text(where: string, value: unknown): string {
  if (typeof value !== 'string' || value === '' || value.length > 200) fail(`${where} must be a short text`);
  return value;
}
function number(where: string, value: unknown, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !(value >= min && value <= max) || (integer && !Number.isInteger(value))) {
    fail(`${where} must be ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}`);
  }
  return value;
}

const FIXED_NODES: Readonly<Record<string, NodeKind>> = { traffic: 'traffic', balancer: 'balancer', db: 'database' };

function parseCanvas(where: string, value: unknown): Canvas {
  const raw = record(where, value, ['nodes', 'links']);
  const nodes = list(`${where}.nodes`, raw['nodes'], 9).map((item, i): CanvasNode => {
    const at = `${where}.nodes[${i}]`;
    const node = record(at, item, ['id', 'kind', 'x', 'y']);
    const id = text(`${at}.id`, node['id']);
    const kind = Object.hasOwn(FIXED_NODES, id) ? FIXED_NODES[id] : /^api-[1-6]$/.test(id) ? 'api' : undefined;
    if (kind === undefined || kind !== node['kind']) fail(`${at} is not a supported component`);
    return { id, kind, x: number(`${at}.x`, node['x'], -1e5, 1e5), y: number(`${at}.y`, node['y'], -1e5, 1e5) };
  });
  if (new Set(nodes.map((n) => n.id)).size !== nodes.length) fail(`${where}.nodes repeats a component`);
  let canvas: Canvas = { nodes, links: [] };
  if (replicas(canvas).some((n, i) => n.id !== `api-${i + 1}`)) fail(`${where}: replicas must be numbered from api-1`);
  list(`${where}.links`, raw['links'], 13).forEach((item, i) => {
    const link = record(`${where}.links[${i}]`, item, ['source', 'target']);
    const source = text(`${where}.links[${i}].source`, link['source']);
    const target = text(`${where}.links[${i}].target`, link['target']);
    const blocked = connectBlocked(canvas, source, target);
    if (blocked !== null) fail(`${where}.links[${i}]: ${blocked}`);
    canvas = { ...canvas, links: [...canvas.links, { source, target }] };
  });
  return canvas;
}

function parseScenario(value: unknown, index: number): Scenario {
  const where = `scenarios[${index}]`;
  const raw = record(where, value, ['id', 'experiment', 'model_profile', 'canvas']);
  const experiment = unwrap(`${where}.experiment`, validateExperiment(raw['experiment']));
  const canvas = parseCanvas(`${where}.canvas`, raw['canvas']);
  const count = replicas(canvas).length;
  if (count !== experiment.architecture.application.replicas && (count > 0 || canvasIssues(canvas).length === 0)) {
    fail(`${where}: the canvas and the experiment disagree about the number of replicas`);
  }
  return {
    id: text(`${where}.id`, raw['id']),
    experiment,
    profile: unwrap(`${where}.model_profile`, validateProfile(raw['model_profile'])),
    canvas,
  };
}

function parseRun(value: unknown, index: number): Run {
  const where = `runs[${index}]`;
  const raw = record(where, value, ['id', 'number', 'scenario_id', 'completed_at', 'wall_ms', 'result']);
  const result = unwrap(`${where}.result`, validateResult(raw['result']));
  if (result.result_type !== 'predicted' || result.status !== 'completed') fail(`${where} is not a completed prediction`);
  unwrap(`${where}.result.provenance.model_profile`, validateProfile(result.provenance.model_profile));
  if (archlabComponents(result) === null) fail(`${where}.result has no readable ArchLab resource data`);
  const completedAt = text(`${where}.completed_at`, raw['completed_at']);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(completedAt)) fail(`${where}.completed_at must be a UTC time`);
  return {
    id: text(`${where}.id`, raw['id']),
    number: number(`${where}.number`, raw['number'], 1, 1e9, true),
    scenarioId: text(`${where}.scenario_id`, raw['scenario_id']),
    completedAt,
    wallMs: number(`${where}.wall_ms`, raw['wall_ms'], 0, 1e7),
    result,
  };
}

export function parseWorkspace(source: string): Validation<Workspace> {
  try {
    const value = parseStrictJson(source);
    if (typeof value !== 'object' || value === null || (value as Record<string, unknown>)['format'] !== WORKSPACE_FORMAT) {
      fail('This is not an ArchLab workspace file');
    }
    const version = (value as Record<string, unknown>)['version'];
    if (version !== WORKSPACE_VERSION) {
      fail(`Workspace version ${version === undefined ? 'missing' : JSON.stringify(version)} is not supported; this ArchLab reads version ${WORKSPACE_VERSION}`);
    }
    const raw = record('workspace', value, [
      'format', 'version', 'active_scenario_id', 'baseline_run_id', 'next_run_number', 'scenarios', 'runs',
    ]);
    const scenarios = list('scenarios', raw['scenarios'], MAX_SCENARIOS).map(parseScenario);
    const runs = list('runs', raw['runs'], MAX_RUNS).map(parseRun);
    if (scenarios.length === 0) fail('The workspace has no scenarios');
    for (const [name, items] of [['scenarios', scenarios], ['runs', runs]] as const) {
      if (new Set(items.map((i) => i.id)).size !== items.length) fail(`${name} repeats an id`);
    }
    const activeId = text('active_scenario_id', raw['active_scenario_id']);
    if (!scenarios.some((s) => s.id === activeId)) fail('active_scenario_id does not match a scenario');
    const baseline = raw['baseline_run_id'];
    if (baseline !== null && !runs.some((r) => r.id === baseline)) fail('baseline_run_id does not match a run');
    const nextRunNumber = number('next_run_number', raw['next_run_number'], 1, 1e9, true);
    if (runs.some((r) => r.number >= nextRunNumber)) fail('next_run_number must be higher than every run number');
    return { ok: true, value: { scenarios, activeId, runs, baselineRunId: baseline as string | null, nextRunNumber } };
  } catch (error) {
    if (error instanceof StrictJsonError) return { ok: false, stage: 'syntax', errors: [error.message] };
    if (error instanceof FileError) return { ok: false, stage: 'structure', errors: [error.message] };
    throw error;
  }
}

const isNumber = (v: unknown): v is number => typeof v === 'number';
const isNumberOrNull = (v: unknown): boolean => v === null || isNumber(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** ArchLab's resource data from a report, or null if it is absent or malformed. */
export function archlabComponents(result: SharedResult): ArchlabComponents | null {
  const raw = result.components['archlab'];
  if (!isRecord(raw) || raw['version'] !== 'archlab-components-v1') return null;
  const { resources, bottleneck, run } = raw;
  if (!Array.isArray(resources) || !isRecord(bottleneck) || !isRecord(run)) return null;
  const resourcesOk = resources.every(
    (r) =>
      isRecord(r) && isText(r['id']) && isText(r['kind']) &&
      ['slots', 'modeled_busy_fraction', 'mean_queue_length', 'peak_queue_length', 'arrivals_in_window', 'wait_samples', 'abandoned_waits'].every((k) => isNumber(r[k])) &&
      ['mean_wait_ms', 'max_wait_ms', 'millicores'].every((k) => isNumberOrNull(r[k])),
  );
  const { candidates, explanation, verdict } = bottleneck;
  const bottleneckOk = Array.isArray(candidates) && candidates.every(isText) && isText(explanation) && isText(verdict);
  const runOk = ['attempts', 'successes', 'timeouts', 'events', 'virtual_end_us'].every((k) => isNumber(run[k]));
  return resourcesOk && bottleneckOk && runOk ? (raw as unknown as ArchlabComponents) : null;
}
