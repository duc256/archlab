import { useState, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, Download, Flag, LoaderCircle } from 'lucide-react';
import type { ModelProfile } from '../domain/types.ts';
import type { ArchlabComponents, Diagnostics } from '../engine/report.ts';
import type { ResourceReport } from '../engine/simulation.ts';
import { archlabComponents } from '../workspace/file.ts';
import type { Run } from '../workspace/model.ts';
import { bottleneckName, LOAD_LABELS, loadState, resourceName } from '../workspace/resources.ts';
import { LoadBar } from './ArchitectureCanvas.tsx';
import { ScrollArea } from './controls.tsx';
import { download, fileName, formatNumber, toJson } from './format.ts';
import { Help } from './help.tsx';
import { KindTag, Metric } from './Metrics.tsx';
import { CalibrationScope, ProfileProvenance } from './ProfileProvenance.tsx';
import { describeProfile } from './profiles.ts';
import { TimeSeriesChart } from './TimeSeriesChart.tsx';

export const runLabel = (run: Run): string => `Run ${run.number}: ${run.result.experiment.name}`;

/** Why a shown run does not describe what is on the canvas now, or null. */
export type Staleness = 'edited' | 'other-scenario' | null;

interface Props {
  readonly runs: readonly Run[];
  readonly run: Run | null;
  readonly diagnostics: Diagnostics | null;
  readonly staleness: Staleness;
  readonly isBaseline: boolean;
  readonly runControl: ReactNode;
  readonly running: boolean;
  readonly onShow: (runId: string) => void;
  readonly onBaseline: () => void;
}

export function ResultsView({ runs, run, diagnostics, staleness, isBaseline, runControl, running, onShow, onBaseline }: Props) {
  if (run === null) {
    return (
      <div className="page empty">
        {running && <LoaderCircle aria-hidden size={28} className="muted" />}
        <h2>{running ? 'Simulating…' : 'No results yet'}</h2>
        <p>{running ? 'Results appear here when the run completes.' : 'Run the simulation to predict throughput, latency and queues for this scenario.'}</p>
        {!running && runControl}
      </div>
    );
  }
  const { result } = run;
  const name = result.experiment.name;
  return (
    <div className="page" data-testid="results">
      <div className="page-head">
        <label className="inline">
          Showing
          <select value={run.id} onChange={(e) => { onShow(e.target.value); }}>
            {runs.toReversed().map((r) => <option key={r.id} value={r.id}>{runLabel(r)}</option>)}
          </select>
        </label>
        <button type="button" disabled={isBaseline} onClick={onBaseline}>
          <Flag aria-hidden size={15} /> {isBaseline ? 'Saved as baseline' : 'Save as baseline'}
        </button>
        <button type="button" onClick={() => { download(fileName(name, `.run-${run.number}.result.json`), toJson(result)); }}>
          <Download aria-hidden size={15} /> Export result
        </button>
        {diagnostics !== null && (
          <button type="button" onClick={() => {
            download(fileName(name, `.run-${run.number}.trace.json`), toJson({ result_id: result.result_id, wall_ms: run.wallMs, ...diagnostics }));
          }}>
            <Download aria-hidden size={15} /> Export trace
          </button>
        )}
      </div>
      {staleness !== null && (
        <p className="notice" data-testid="stale">
          {staleness === 'edited'
            ? 'The inputs have changed since this run. These numbers describe the earlier inputs.'
            : 'This run belongs to a different scenario from the one that is open.'}
        </p>
      )}
      <RunReport run={run} diagnostics={diagnostics} />
    </div>
  );
}

function RunReport({ run, diagnostics }: { readonly run: Run; readonly diagnostics: Diagnostics | null }) {
  const { result } = run;
  const { counts, metrics, experiment } = result;
  const archlab = archlabComponents(result);
  if (counts === null || metrics === null || archlab === null) return null;
  const criteria = experiment.success_criteria;
  const met = result.evaluation === 'pass';
  const profile = result.provenance.model_profile as unknown as ModelProfile;
  const requirement = (text: string, ok: boolean): ReactNode => (
    <>Needs {text}: <span className={ok ? 'met' : 'unmet'}>{ok ? 'Met' : 'Not met'}</span></>
  );
  const bottleneck = bottleneckName(archlab);
  return (
    <>
      <div className="verdict">
        <h2 className={met ? 'met' : 'unmet'} data-testid="verdict">
          {met ? <CircleCheck aria-hidden size={22} /> : <CircleAlert aria-hidden size={22} />}
          {met ? 'Requirements met' : 'Requirements not met'}
        </h2>
        <p>
          <KindTag kind="predicted" /> The simulation itself completed in {formatNumber(run.wallMs, 'ms', 0)} on this computer.{' '}
          {!met && 'The predicted architecture falls short of at least one requirement below. '}
          <span data-testid="calibration">
            {describeProfile(profile).summary}
          </span>
        </p>
        <CalibrationScope profile={profile} experiment={experiment} />
      </div>

      <div className="tiles" role="group" aria-label="Predicted performance" data-testid="metrics">
        <Metric label="Successful throughput" value={metrics.successful_throughput_rps} unit="requests/s" digits={1}
          note={requirement(`at least ${formatNumber(criteria.min_throughput_rps)}`, metrics.successful_throughput_rps >= criteria.min_throughput_rps)} />
        <Metric label="p95 latency" value={metrics.p95_latency_ms} unit="ms"
          note={requirement(`at most ${formatNumber(criteria.max_p95_latency_ms, 'ms')}`, metrics.p95_latency_ms !== null && metrics.p95_latency_ms <= criteria.max_p95_latency_ms)} />
        <Metric label="Error rate" value={metrics.error_rate_percent} unit="%"
          note={requirement(`at most ${formatNumber(criteria.max_error_rate_percent, '%')}`, metrics.error_rate_percent !== null && metrics.error_rate_percent <= criteria.max_error_rate_percent)} />
        <Metric label="p50 latency" value={metrics.p50_latency_ms} unit="ms" note="Median. No requirement" />
        <Metric label="p99 latency" value={metrics.p99_latency_ms} unit="ms" note="No requirement" />
      </div>
      <Help topic="predicted" />

      <section>
        <h2>Bottleneck</h2>
        <div className={bottleneck === null ? 'callout' : 'callout callout-found'}>
          {bottleneck === null ? <CircleCheck aria-hidden size={22} /> : <Flag aria-hidden size={22} />}
          <div>
            <strong data-testid="bottleneck-name">{bottleneck === null ? 'No clear bottleneck' : `Likely bottleneck: ${bottleneck}`}</strong>
            <p data-testid="bottleneck">{archlab.bottleneck.explanation}</p>
          </div>
        </div>
        <ResourceTable archlab={archlab} />
        <Help topic="bottleneck" />
      </section>

      <section>
        <h2>Over time</h2>
        {diagnostics === null ? (
          <p>
            The time series and trace of this run are not kept after the page closes or after several newer runs. The same
            inputs always give the same run, so open its scenario and run it again to see them.
          </p>
        ) : (
          <Charts key={run.id} run={run} resources={archlab.resources} diagnostics={diagnostics} />
        )}
      </section>

      <div className="columns">
      <section>
        <h2>Request counts</h2>
        <table data-testid="counts">
          <caption>Requests started in the measurement window</caption>
          <tbody>
            <tr><th scope="row">Attempted</th><td>{formatNumber(counts.attempted)}</td></tr>
            <tr><th scope="row">Succeeded</th><td>{formatNumber(counts.successful)}</td></tr>
            <tr><th scope="row">Failed</th><td>{formatNumber(counts.failed)}</td></tr>
            <tr><th scope="row">of which timed out</th><td>{formatNumber(counts.timeouts)}</td></tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>Model profile</h2>
        <ProfileProvenance profile={profile} />
      </section>
      </div>

      <section>
        <h2>What this prediction leaves out</h2>
        <ul data-testid="limitations">
          {[...result.warnings, ...profile.limitations].map((text) => <li key={text}>{text}</li>)}
        </ul>
        <p className="hint">Profile {profile.profile_id}, engine {result.provenance.engine_version}, result {result.result_id}.</p>
      </section>
    </>
  );
}

function ResourceTable({ archlab }: { readonly archlab: ArchlabComponents }) {
  return (
    <ScrollArea label="Modeled resources">
      <table data-testid="resources">
        <caption className="visually-hidden">Modeled resources</caption>
        <thead>
          <tr>
            <th scope="col">Resource</th><th scope="col">State</th><th scope="col">Modeled busy</th><th scope="col">Mean queue</th>
            <th scope="col">Peak queue</th><th scope="col">Mean wait</th><th scope="col">Longest wait</th><th scope="col">Timed out waiting</th><th scope="col">Slots</th>
          </tr>
        </thead>
        <tbody>
          {archlab.resources.map((r) => (
            <tr key={r.id} className={archlab.bottleneck.candidates.includes(r.id) ? 'candidate' : undefined}>
              <th scope="row">{resourceName(r.id)}</th>
              <td><span className={`state state-${loadState(r)}`}>{LOAD_LABELS[loadState(r)]}</span></td>
              <td>
                <span className="busy">
                  <LoadBar busy={r.modeled_busy_fraction} state={loadState(r)} />
                  {formatNumber(r.modeled_busy_fraction * 100, '%', 1)}
                </span>
              </td>
              <td>{formatNumber(r.mean_queue_length, '', 2)}</td>
              <td>{formatNumber(r.peak_queue_length)}</td>
              <td>{formatNumber(r.mean_wait_ms, 'ms', 2)}</td>
              <td>{formatNumber(r.max_wait_ms, 'ms', 2)}</td>
              <td>{formatNumber(r.abandoned_waits)}</td>
              <td>{formatNumber(r.slots)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollArea>
  );
}

function Charts({ run, resources, diagnostics }: { readonly run: Run; readonly resources: readonly ResourceReport[]; readonly diagnostics: Diagnostics }) {
  const busiest = [...resources].sort(
    (a, b) => b.mean_queue_length - a.mean_queue_length || b.modeled_busy_fraction - a.modeled_busy_fraction,
  )[0];
  const [resourceId, setResourceId] = useState(busiest?.id ?? '');
  const { workload } = run.result.experiment;
  const { bin_width_us: binWidthUs, outcomes, series } = diagnostics;
  const warmupUs = workload.warmup_seconds * 1e6;
  const endUs = warmupUs + workload.duration_seconds * 1e6;
  const seconds = (i: number): number => (Math.min(endUs, (i + 1) * binWidthUs) - i * binWidthUs) / 1e6;
  const perSecond = (counts: readonly number[]): number[] => counts.map((count, i) => count / seconds(i));
  const shared = { binWidthUs, endUs, warmupUs };
  const selected = series.find((s) => s.id === resourceId);
  const slots = resources.find((r) => r.id === resourceId)?.slots ?? 1;
  const drained = outcomes.succeeded_during_drain + outcomes.timed_out_during_drain;
  return (
    <>
      <TimeSeriesChart title="Requests finishing" unit="per second" {...shared} series={[
        { name: 'Succeeded', className: 'series-success', values: perSecond(outcomes.succeeded) },
        { name: 'Timed out', className: 'series-timeout', values: perSecond(outcomes.timed_out) },
      ]} />
      {drained > 0 && (
        <p className="hint">
          After the window closed, {formatNumber(outcomes.succeeded_during_drain)} more succeeded and{' '}
          {formatNumber(outcomes.timed_out_during_drain)} more timed out. They are not on the chart.
        </p>
      )}
      <label className="inline">
        Resource
        <select value={resourceId} onChange={(e) => { setResourceId(e.target.value); }}>
          {resources.map((r) => <option key={r.id} value={r.id}>{resourceName(r.id)}</option>)}
        </select>
      </label>
      {selected !== undefined && (
        <div className="charts">
          <TimeSeriesChart title="Queue length" unit="mean requests waiting" {...shared}
            series={[{ name: 'Waiting', className: 'series-queue', values: selected.mean_queue_length }]} />
          <TimeSeriesChart title="Modeled busy" unit="% of slots" {...shared}
            series={[{ name: 'Modeled busy', className: 'series-busy', values: selected.mean_busy_slots.map((v) => (100 * v) / slots) }]} />
        </div>
      )}
      <p className="hint">Each step is the exact average over {formatDurationSeconds(binWidthUs)} of virtual time, over all requests.</p>
    </>
  );
}

const formatDurationSeconds = (us: number): string => formatNumber(us / 1e6, 's', 2);

