import { describe, expect, it } from 'vitest';
import { formatNumber, formatSigned } from '../../src/app/format.ts';
import { GUIDE_STEPS, nextStep } from '../../src/app/guide.ts';
import { assessBottleneck } from '../../src/engine/bottleneck.ts';
import { predict } from '../../src/engine/report.ts';
import { connect, disconnect, moveNode, removeNodes, replicas } from '../../src/workspace/canvas.ts';
import { archlabComponents } from '../../src/workspace/file.ts';
import { canRedo, canUndo, createHistory, MAX_UNDO, reduceHistory, type History, type HistoryAction } from '../../src/workspace/history.ts';
import { activeScenario, createScenario, createWorkspace } from '../../src/workspace/model.ts';
import { bottleneckName, loadState, resourceName, resourceNode, tiers } from '../../src/workspace/resources.ts';
import { illustrative, loadExperiment, testRandom } from './helpers.ts';

const baseline = loadExperiment('examples/baseline.json');
const overloaded = loadExperiment('examples/overloaded-api.json');
const withApi = (changes: object) => ({ ...baseline, architecture: { ...baseline.architecture, application: { ...baseline.architecture.application, ...changes } } });

describe('undo', () => {
  const start = (): History => createHistory(createWorkspace(createScenario('a', baseline, illustrative())));
  const play = (h: History, ...actions: HistoryAction[]): History => actions.reduce(reduceHistory, h);
  const now = ({ workspace }: History) => activeScenario(workspace);
  const move = (x: number): HistoryAction => ({ type: 'edit-canvas', edit: (c) => moveNode(c, 'db', x, 0), group: 'move:db' });

  it('takes back and repeats edits of the canvas and of the settings', () => {
    const h = start();
    const edited = play(h, { type: 'edit-canvas', edit: (c) => removeNodes(c, ['db']) }, { type: 'set-experiment', experiment: withApi({ replicas: 3 }) });
    const back = play(edited, { type: 'undo' }, { type: 'undo' });
    expect(now(back)).toEqual(now(h));
    expect([canUndo(back), canRedo(back)]).toEqual([false, true]);
    expect(reduceHistory(back, { type: 'undo' })).toBe(back);
    expect(now(play(back, { type: 'redo' }, { type: 'redo' }))).toEqual(now(edited));
  });
  it('treats one drag, or typing in one field, as one edit', () => {
    let h = play(start(), move(1), move(2), move(3), { type: 'end-group' }, move(4), move(5));
    expect(h.past).toHaveLength(2);
    h = play(start(), { type: 'set-experiment', experiment: withApi({ db_pool_size: 1 }) }, { type: 'set-experiment', experiment: withApi({ db_pool_size: 15 }) });
    expect(now(play(h, { type: 'undo' })).experiment.architecture.application.db_pool_size).toBe(10);
    h = play(start(), { type: 'set-experiment', experiment: withApi({ replicas: 2 }) }, { type: 'set-experiment', experiment: withApi({ replicas: 3 }) });
    expect(replicas(now(play(h, { type: 'undo' })).canvas)).toHaveLength(2);
  });
  it('leaves the workload, the name and other scenarios alone', () => {
    let h = play(start(), { type: 'set-experiment', experiment: withApi({ replicas: 2 }) });
    const { experiment } = now(h);
    h = play(h, { type: 'set-experiment', experiment: { ...experiment, name: 'renamed', workload: { ...experiment.workload, virtual_users: 7 } } });
    expect(h.past).toHaveLength(1);
    expect(now(play(h, { type: 'undo' })).experiment).toMatchObject({ name: 'renamed', workload: { virtual_users: 7 }, architecture: baseline.architecture });
    h = play(h, { type: 'add-scenario', scenario: createScenario('b', overloaded, illustrative()) });
    expect(canUndo(h)).toBe(false);
    h = play(h, { type: 'select-scenario', id: 'a' });
    expect(canUndo(h)).toBe(true);
    expect(play(h, { type: 'remove-scenario', id: 'a' }).past).toEqual([]);
  });
  it('is bounded, forgets redo after a new edit and always restores exactly', () => {
    const random = testRandom(5);
    let h = start();
    const seen = [now(h)];
    for (let i = 0; i < MAX_UNDO; i += 1) {
      const pick = random(3);
      h = play(h, pick === 0 ? { type: 'edit-canvas', edit: (c) => moveNode(c, 'traffic', i + 1, 0) }
        : pick === 1 ? { type: 'set-experiment', experiment: { ...now(h).experiment, architecture: withApi({ replicas: 1 + (i % 6), cpu_millicores: 250 + i }).architecture } }
          : { type: 'edit-canvas', edit: (c) => moveNode(c.links.some((l) => l.target === 'db' && l.source === 'api-1') ? disconnect(c, [{ source: 'api-1', target: 'db' }]) : connect(c, 'api-1', 'db'), 'db', i, i) });
      if (h.past.length === seen.length) seen.push(now(h));
    }
    for (const expected of seen.slice(0, -1).reverse()) {
      h = play(h, { type: 'undo' });
      expect(now(h)).toEqual(expected);
    }
    for (let i = 0; i < 2 * MAX_UNDO; i += 1) h = play(h, { type: 'edit-canvas', edit: (c) => moveNode(c, 'db', 1000 + i, 0) });
    expect(h.past).toHaveLength(MAX_UNDO);
    expect(canRedo(h)).toBe(false);
  });
});

describe('resource states', () => {
  it('agree with the bottleneck heuristic of the engine', () => {
    const [base] = archlabComponents(predict('x', baseline, illustrative()).result)?.resources ?? [];
    if (base === undefined) throw new Error('no resources');
    for (const busy of [0, 0.84, 0.85, 1]) {
      for (const queue of [0, 0.99, 1, 50]) {
        const resource = { ...base, modeled_busy_fraction: busy, mean_queue_length: queue };
        expect(loadState(resource) === 'saturated').toBe(assessBottleneck([resource]).candidates.length === 1);
      }
    }
  });
  it('names the bottleneck of the guided example, which a second replica removes', () => {
    const at = (count: number) => {
      const { application } = overloaded.architecture;
      const { result } = predict('x', { ...overloaded, architecture: { ...overloaded.architecture, application: { ...application, replicas: count } } }, illustrative());
      const parts = archlabComponents(result);
      if (parts === null) throw new Error('run failed');
      return { result, parts };
    };
    const one = at(1);
    expect(one.result.evaluation).toBe('fail');
    expect(bottleneckName(one.parts)).toBe('API replica 1 CPU');
    expect(tiers(one.parts).filter((t) => t.candidate).map((t) => t.name)).toEqual(['API CPU, busiest replica']);
    const two = at(2);
    expect(two.result.evaluation).toBe('pass');
    expect(bottleneckName(two.parts)).toBeNull();
    expect(tiers(two.parts)).toHaveLength(4);
    expect(bottleneckName({ ...two.parts, bottleneck: { ...two.parts.bottleneck, candidates: ['api-1', 'api-2'] } })).toBe('CPU of every API replica');
    expect(bottleneckName({ ...two.parts, bottleneck: { ...two.parts.bottleneck, candidates: ['balancer', 'api-2.pool'] } })).toBe('Load balancer CPU, API replica 2 connections');
    expect([resourceNode('api-2.pool'), resourceName('db')]).toEqual(['api-2', 'PostgreSQL CPU']);
  });
});

describe('guide', () => {
  it('moves on when a step is done, also when steps are done early', () => {
    const through = (...events: Parameters<typeof nextStep>[1][]) => events.reduce<number | null>(nextStep, 0);
    expect(through('opened', 'selected', 'completed', 'read', 'edited', 'completed', 'compared', 'finished')).toBeNull();
    expect(GUIDE_STEPS.map(() => 'next' as const).reduce<number | null>(nextStep, 0)).toBeNull();
    expect(through('completed')).toBe(3);
    expect(through('edited', 'compared')).toBe(0);
    expect(nextStep(null, 'completed')).toBeNull();
  });
});

it('never shows a negative zero', () => {
  expect([formatNumber(-0.0001, 'ms'), formatSigned(-0.01, '%', 1), formatSigned(-0.2, '%', 1), formatSigned(2, '%')]).toEqual(['0 ms', '0%', '-0.2%', '+2%']);
});
