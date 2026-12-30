import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Experiment } from '../../src/domain/types.ts';
import { predict, type Diagnostics } from '../../src/engine/report.ts';
import { PlaybackClock } from '../../src/app/playbackClock.ts';
import { archlabComponents } from '../../src/workspace/file.ts';
import { buildPlayback, frameAt, MAX_TOKENS, MAX_TOKENS_PER_GROUP, nextActivity, SPEEDS_US } from '../../src/workspace/playback.ts';
import { illustrative, loadExperiment, read } from './helpers.ts';

function record(experiment: Experiment, limits = {}): { diagnostics: Diagnostics; endUs: number } {
  const { result, diagnostics } = predict('x', experiment, illustrative(), { trace: true, limits });
  const end = archlabComponents(result)?.run.virtual_end_us;
  if (diagnostics === null || end === undefined) throw new Error('run failed');
  return { diagnostics, endUs: end };
}
const smoke = loadExperiment('examples/smoke.json');
const flash = loadExperiment('examples/10k-modeled-users.json');
const sustained = loadExperiment('examples/10k-sustained-load.json');
const single = { ...smoke, workload: { ...smoke.workload, virtual_users: 1, warmup_seconds: 0, duration_seconds: 1 } };

const golden = JSON.parse(read('tests/fixtures/predictions.json')) as { file: string; sha256: string; metrics: object }[];
describe('engine results are unchanged', () => {
  // Outputs of this engine with the illustrative profile, recorded once. They are not measurements.
  it.each(golden.map((g) => [g.file, g] as const))('%s gives the recorded prediction', (file, { sha256, metrics }) => {
    const { result } = predict('golden', loadExperiment(file), illustrative(), { trace: true });
    expect(result.metrics).toEqual(metrics);
    expect(createHash('sha256').update(JSON.stringify(result)).digest('hex')).toBe(sha256);
  });
});

describe('outcome series', () => {
  it.each([['smoke', smoke], ['flash crowd', flash], ['sustained', sustained]] as const)('adds up to the run totals for %s', (_n, experiment) => {
    const { result, diagnostics } = predict('x', experiment, illustrative());
    const run = archlabComponents(result)?.run;
    const outcomes = diagnostics?.outcomes;
    if (run === undefined || outcomes === undefined) throw new Error('run failed');
    const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
    expect(sum(outcomes.started)).toBe(run.attempts);
    expect(sum(outcomes.succeeded) + outcomes.succeeded_during_drain).toBe(run.successes);
    expect(sum(outcomes.timed_out) + outcomes.timed_out_during_drain).toBe(run.timeouts);
    const { warmup_seconds: w, duration_seconds: d } = experiment.workload;
    expect((w * 1e6) % (diagnostics?.bin_width_us ?? 1)).toBe(0);
    const firstBin = (w * 1e6) / (diagnostics?.bin_width_us ?? 1);
    expect(sum(outcomes.started.slice(firstBin))).toBe(result.counts?.attempted);
    expect(sum(outcomes.succeeded.slice(firstBin))).toBe(result.counts?.window_successful_completions);
    expect(outcomes.started.length).toBeLessThanOrEqual(600);
    expect(outcomes.started).toHaveLength(Math.ceil(((w + d) * 1e6) / (diagnostics?.bin_width_us ?? 1)));
  });
});

describe('playback', () => {
  it('reproduces the exact route and timing of a lone request', () => {
    const { diagnostics, endUs } = record(single);
    const [first] = buildPlayback(diagnostics, endUs).timelines;
    expect(first).toMatchObject({ startUs: 0, endUs: 1640, outcome: 'success' });
    expect(first?.segments.map((s) => [s.fromUs, s.toUs, s.kind === 'travel' ? `${s.source}>${s.target}` : `${s.kind} ${s.node}`])).toEqual([
      [0, 300, 'traffic>balancer'], [300, 540, 'processing balancer'], [540, 640, 'balancer>api-1'], [640, 710, 'processing api-1'],
      [710, 810, 'api-1>db'], [810, 930, 'processing db'], [930, 1030, 'db>api-1'], [1030, 1080, 'processing api-1'],
      [1080, 1180, 'api-1>balancer'], [1180, 1340, 'processing balancer'], [1340, 1640, 'balancer>traffic'],
    ]);
  });
  it.each([['smoke', smoke], ['flash crowd', flash], ['three replicas', loadExperiment('examples/three-replicas.json')]] as const)(
    'covers every sampled request of %s without gaps', (_n, experiment) => {
      const { diagnostics, endUs } = record(experiment);
      const playback = buildPlayback(diagnostics, endUs);
      expect(playback.timelines).toHaveLength(diagnostics.trace_summary.sampled_requests);
      expect(playback.incomplete).toBe(0);
      for (const t of playback.timelines) {
        let at = t.startUs;
        for (const s of t.segments) {
          if (s.fromUs !== at || s.toUs <= s.fromUs) throw new Error(`gap in request ${t.requestId}`);
          at = s.toUs;
        }
        if (at !== t.endUs) throw new Error(`request ${t.requestId} ends early`);
      }
    });
  it('shows timeouts where the trace shows them', () => {
    const { diagnostics, endUs } = record(flash);
    const playback = buildPlayback(diagnostics, endUs);
    expect(playback.successEnds).toEqual([]);
    const before = frameAt(playback, 1_999_999, 100_000);
    expect(before.timedOut).toBe(0);
    expect(before.nodes.get('balancer')?.waiting).toBeGreaterThan(100);
    const after = frameAt(playback, 2_000_000, 100_000);
    expect(after).toMatchObject({ inFlight: 0, timedOut: before.inFlight });
    expect(after.tokens.every((t) => t.state === 'timeout')).toBe(true);
  });
  it('bounds drawing and reports what is not drawn', () => {
    const { diagnostics, endUs } = record(flash);
    const playback = buildPlayback(diagnostics, endUs);
    for (let t = 0; t <= endUs; t += 25_000) {
      const frame = frameAt(playback, t, 100_000);
      expect(frame.tokens.length).toBeLessThanOrEqual(MAX_TOKENS);
      const active = frame.tokens.filter((k) => k.state === 'travel' || k.state === 'waiting' || k.state === 'processing').length;
      expect(active + frame.hidden).toBe(frame.inFlight);
      for (const k of frame.tokens) if (k.state !== 'travel') expect(k.slot).toBeLessThan(MAX_TOKENS_PER_GROUP);
    }
  });
  it('never guesses how a truncated request ended', () => {
    const { diagnostics, endUs } = record(smoke);
    const trace = diagnostics.trace.slice(0, 30);
    const playback = buildPlayback({ ...diagnostics, trace }, endUs);
    const cut = playback.timelines.filter((t) => t.outcome === 'unknown');
    expect(cut.length).toBe(playback.incomplete);
    expect(cut.length).toBeGreaterThan(0);
    const last = trace.at(-1)?.time_us ?? 0;
    expect(cut.every((t) => t.endUs <= last)).toBe(true);
    expect(frameAt(playback, last + 1, 0)).toMatchObject({ inFlight: 0, tokens: [] });
  });
  it('handles an empty trace', () => {
    const { diagnostics, endUs } = record(smoke);
    const playback = buildPlayback({ ...diagnostics, trace: [] }, endUs);
    expect(frameAt(playback, 5, 10)).toMatchObject({ tokens: [], inFlight: 0 });
    expect(nextActivity(playback, 0, 10)).toBe(endUs);
  });
});

describe('playback clock', () => {
  const { diagnostics, endUs } = record(smoke);
  const make = () => new PlaybackClock(buildPlayback(diagnostics, endUs));
  it('moves only while playing, at the chosen speed', () => {
    const clock = make();
    clock.setSkipIdle(false);
    clock.setSpeed(SPEEDS_US[1]);
    clock.advance(100);
    expect(clock.getState().timeUs).toBe(0);
    clock.play();
    clock.advance(100);
    expect(clock.getState().timeUs).toBe(200);
    clock.pause();
    clock.advance(100);
    expect(clock.getState().timeUs).toBe(200);
  });
  it('skips gaps, stops at the end and restarts', () => {
    const clock = make();
    clock.play();
    clock.seek(50_000);
    clock.advance(1);
    expect(clock.playback.timelines.some((t) => t.startUs === clock.getState().timeUs)).toBe(true);
    clock.setSpeed(5_000_000);
    for (let i = 0; i < 5000 && clock.getState().playing; i += 1) clock.advance(1000);
    expect(clock.getState()).toMatchObject({ playing: false, timeUs: endUs });
    clock.play();
    expect(clock.getState()).toMatchObject({ playing: true, timeUs: 0 });
  });
  it('clamps seeking and ignores unknown speeds', () => {
    const clock = make();
    const { speedUs } = clock.getState();
    clock.setSpeed(3);
    clock.seek(-5);
    expect(clock.getState()).toMatchObject({ timeUs: 0, speedUs });
    clock.seek(1e12);
    expect(clock.getState().timeUs).toBe(endUs);
  });
});
