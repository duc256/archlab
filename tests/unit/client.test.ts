import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { predict } from '../../src/engine/report.ts';
import { SimulationClient, type WorkerLike } from '../../src/worker/client.ts';
import type { RunMessage, WorkerMessage } from '../../src/worker/protocol.ts';
import { illustrative, loadExperiment } from './helpers.ts';

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike['onmessage'] = null;
  onerror: WorkerLike['onerror'] = null;
  readonly posted: RunMessage[] = [];
  terminated = false;
  postMessage(message: RunMessage): void { this.posted.push(message); }
  terminate(): void { this.terminated = true; }
  emit(data: WorkerMessage): void { this.onmessage?.({ data } as MessageEvent<WorkerMessage>); }
}

const experiment = loadExperiment('examples/smoke.json');
const profile = illustrative();
const request = (runId: string) => ({ runId, experiment, profile, trace: true });
const ended = (runId: string): WorkerMessage => ({ type: 'result', runId, run: predict(runId, experiment, profile) });
const progress = { virtualUs: 1, horizonUs: 2, events: 3, attempts: 4 };

describe('simulation client', () => {
  let workers: FakeWorker[];
  let client: SimulationClient;
  const worker = (i: number): FakeWorker => {
    const w = workers[i];
    if (w === undefined) throw new Error(`worker ${i} was not created`);
    return w;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    workers = [];
    client = new SimulationClient(() => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('delivers progress and the result, and reuses the worker', async () => {
    const seen = vi.fn();
    const first = client.run(request('a'), seen);
    worker(0).emit({ type: 'progress', runId: 'a', progress });
    worker(0).emit(ended('a'));
    expect((await first).kind).toBe('ended');
    expect(seen).toHaveBeenCalledExactlyOnceWith(progress);
    const second = client.run(request('b'), seen);
    worker(0).emit(ended('b'));
    expect((await second).result.result_id).toBe('b');
    expect(workers).toHaveLength(1);
  });
  it('ignores messages from other runs and from terminated workers', async () => {
    const seen = vi.fn();
    const first = client.run(request('a'), seen);
    client.cancel();
    expect(await first).toMatchObject({ kind: 'cancelled', result: { status: 'cancelled', metrics: null } });
    expect(worker(0).terminated).toBe(true);
    let settled = false;
    const second = client.run(request('b'), seen).then((o) => { settled = true; return o; });
    expect(workers).toHaveLength(2);
    worker(0).emit(ended('b'));
    worker(1).emit(ended('a'));
    worker(1).emit({ type: 'progress', runId: 'a', progress });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(seen).not.toHaveBeenCalled();
    worker(1).emit(ended('b'));
    expect((await second).kind).toBe('ended');
  });
  it('the watchdog fires at 30s, not before, and the next run works', async () => {
    const first = client.run(request('a'), () => undefined);
    vi.advanceTimersByTime(29_999);
    expect(worker(0).terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await first).toMatchObject({ kind: 'watchdog', result: { status: 'failed', counts: null } });
    const second = client.run(request('b'), () => undefined);
    worker(1).emit(ended('b'));
    expect((await second).kind).toBe('ended');
    vi.advanceTimersByTime(60_000);
    expect(worker(1).terminated).toBe(false);
  });
  it('recovers from reported errors and crashes', async () => {
    const first = client.run(request('a'), () => undefined);
    worker(0).emit({ type: 'error', runId: 'a', message: 'boom' });
    expect((await first).result.warnings[0]).toMatch(/boom/);
    const second = client.run(request('b'), () => undefined);
    worker(1).onerror?.({ message: 'crash' } as ErrorEvent);
    const crashed = await second;
    expect(crashed).toMatchObject({ kind: 'error', result: { status: 'failed' } });
    expect(crashed.result.warnings[0]).toMatch(/crashed: crash/);
    const third = client.run(request('c'), () => undefined);
    worker(2).emit(ended('c'));
    expect((await third).kind).toBe('ended');
  });
  it('says what to do when the worker script does not load', async () => {
    const first = client.run(request('a'), () => undefined);
    worker(0).onerror?.({} as ErrorEvent);
    expect((await first).result.warnings[0]).toMatch(/did not load. Check the connection and run again/);
  });
  it('allows one run at a time, and cancelling when idle does nothing', async () => {
    client.cancel();
    const first = client.run(request('a'), () => undefined);
    await expect(client.run(request('b'), () => undefined)).rejects.toThrow(/already running/);
    worker(0).emit(ended('a'));
    await first;
    client.cancel();
    expect(worker(0).terminated).toBe(false);
  });
});
