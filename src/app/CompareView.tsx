import { useMemo } from 'react';
import { ArrowLeftRight, Upload } from 'lucide-react';
import { buildIdentity, compareReports, provenanceWarnings, type ComparisonKind } from '../domain/compatibility.ts';
import { compareRuns, isModeled, type DifferenceGroup } from '../domain/runComparison.ts';
import { EVIDENCE_LABELS, evidenceRole } from '../domain/evidenceRole.ts';
import { measuredResources } from '../domain/measuredResources.ts';
import type { Metrics, ModelProfile, SharedResult } from '../domain/types.ts';
import { KNOWN_RUNS } from '../edition/knownRuns.ts';
import type { ArchlabComponents } from '../engine/report.ts';
import { archlabComponents } from '../workspace/file.ts';
import type { Run } from '../workspace/model.ts';
import { bottleneckName, loadState, tiers, type Tier } from '../workspace/resources.ts';
import { LoadBar } from './ArchitectureCanvas.tsx';
import { FileButton, ScrollArea } from './controls.tsx';
import { formatNumber } from './format.ts';
import { KindTag, Metric, Verdict, type ResultKind } from './Metrics.tsx';
import { PairedBars } from './PairedBars.tsx';
import { describeProfile, suppliedProfile } from './profiles.ts';
import { runLabel } from './ResultsView.tsx';

const GROUPS: Readonly<Record<DifferenceGroup, string>> = {
  architecture: 'Architecture', workload: 'Workload', dataset: 'Dataset', requirements: 'Requirements', model: 'Model assumptions',
};

/** Settings by the names used in the inspector. Anything else shows its path only. */
const SETTINGS: Readonly<Record<string, string>> = {
  'architecture.application.replicas': 'API replicas', 'architecture.application.cpu_millicores': 'API CPU limit (m)',
  'architecture.application.memory_mib': 'API memory limit (MiB)', 'architecture.application.db_pool_size': 'Connections per replica',
  'architecture.database.cpu_millicores': 'PostgreSQL CPU limit (m)', 'architecture.database.memory_mib': 'PostgreSQL memory limit (MiB)',
  'architecture.database.max_connections': 'PostgreSQL maximum connections',
  'workload.virtual_users': 'Virtual users', 'workload.think_time_ms': 'Think time (ms)', 'workload.request_timeout_ms': 'Request timeout (ms)',
  'workload.warmup_seconds': 'Warm-up (s)', 'workload.duration_seconds': 'Measurement (s)', 'workload.seed': 'Workload seed',
  'success_criteria.min_throughput_rps': 'Minimum throughput (requests/s)', 'success_criteria.max_p95_latency_ms': 'Maximum p95 latency (ms)',
  'success_criteria.max_error_rate_percent': 'Maximum error rate (%)',
};

export interface Imported {
  readonly report: SharedResult | null;
  readonly errors: readonly string[];
}

interface Props {
  readonly runs: readonly Run[];
  readonly a: Run | null;
  readonly b: Run | null;
  readonly baselineRunId: string | null;
  readonly imported: Imported;
  readonly onPick: (side: 'a' | 'b', runId: string) => void;
  readonly onSwap: () => void;
  readonly onImport: (text: string) => void;
  readonly onImportError: (message: string) => void;
}

export function CompareView(props: Props) {
  const { runs, a, b, imported, onImport, onImportError } = props;
  const { report } = imported;
  return (
    <div className="page" data-testid="compare">
      <section>
        <div className="section-head"><h2>Compare two predictions</h2><KindTag kind="predicted" /></div>
        {runs.length < 2 || a === null || b === null ? <HowToCompare runCount={runs.length} /> : <Predictions {...props} a={a} b={b} />}
      </section>
      <section>
        <div className="section-head"><h2>Check a prediction against a measurement</h2><KindTag kind="predicted" /><span className="muted">against</span><KindTag kind="measured" /></div>
        <p>
          Import a report measured by InfraForge for the same experiment. The file stays in this page and is not saved with the
          workspace. Each comparison covers one measured run. It does not show that the model predicts production latency.
        </p>
        <FileButton label="Import report" icon={<Upload aria-hidden size={15} />} onText={onImport} onError={onImportError} />
        {imported.errors.length > 0 && (
          <div role="alert" className="error" data-testid="import-errors">
            <p>The report was rejected.</p>
            <ul>{imported.errors.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}
        {report !== null && (
          <div className="cards">
            {b === null ? <p className="card">Run a simulation with matching inputs to compare.</p> : <PredictionCard run={b} />}
            <ImportedReport report={report} />
          </div>
        )}
        {report !== null && b !== null && <Measurement prediction={b} report={report} />}
      </section>
    </div>
  );
}

/** What was simulated, in one glance. */
function Facts({ result }: { readonly result: SharedResult }) {
  const { architecture: { application, database }, workload } = result.experiment;
  const profile = result.provenance.model_profile as unknown as ModelProfile | null;
  const facts: readonly (readonly [string, string])[] = [
    ['API', `${application.replicas} × ${application.cpu_millicores}m CPU, ${application.db_pool_size} connections`],
    ['PostgreSQL', `${database.cpu_millicores}m CPU`],
    ['Workload', `${formatNumber(workload.virtual_users)} users, ${formatNumber(workload.think_time_ms)} ms think time`],
    ...(profile === null ? [] : [['Model', suppliedProfile(profile)?.title ?? describeProfile(profile).status[0] ?? profile.profile_id] as const]),
  ];
  return <dl className="facts">{facts.map(([what, value]) => <div key={what}><dt>{what}</dt><dd>{value}</dd></div>)}</dl>;
}

const Headline = ({ metrics }: { readonly metrics: Metrics }) => (
  <div className="tiles tiles-small">
    <Metric label="Throughput" value={metrics.successful_throughput_rps} unit="requests/s" digits={1} />
    <Metric label="p95 latency" value={metrics.p95_latency_ms} unit="ms" />
    <Metric label="Error rate" value={metrics.error_rate_percent} unit="%" />
  </div>
);

function PredictionCard({ run }: { readonly run: Run }) {
  return (
    <div className="card card-predicted">
      <div className="card-head"><KindTag kind="predicted" /><strong>{runLabel(run)}</strong></div>
      <Facts result={run.result} />
      {run.result.metrics !== null && <Headline metrics={run.result.metrics} />}
      <p className="hint">The run chosen as B above. {describeProfile(run.result.provenance.model_profile as unknown as ModelProfile).summary}</p>
    </div>
  );
}

function HowToCompare({ runCount }: { readonly runCount: number }) {
  return (
    <>
      <p>{runCount === 0 ? 'There are no runs to compare yet.' : 'One more run is needed.'} To test a change:</p>
      <ol>
        <li>Run a scenario and choose “Save as baseline” in Results.</li>
        <li>Duplicate the scenario in Design, then change it, for example by adding replicas.</li>
        <li>Run the copy and come back here.</li>
      </ol>
    </>
  );
}

function show(value: unknown): string {
  if (value === undefined) return 'None';
  if (typeof value === 'number') return formatNumber(value);
  if (Array.isArray(value)) return value.length === 1 ? '1 entry' : `${value.length} entries`;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function Predictions({ runs, a, b, baselineRunId, onPick, onSwap }: Props & { readonly a: Run; readonly b: Run }) {
  const comparison = useMemo(() => compareRuns(a.result, b.result), [a, b]);
  const card = (side: 'a' | 'b', value: Run) => (
    <div className={`card card-${side}`}>
    <label className="card-head">
      <span className={`side side-${side}`}>{side.toUpperCase()}</span>
      <select aria-label={`Run ${side.toUpperCase()}`} value={value.id} onChange={(e) => { onPick(side, e.target.value); }}>
        {runs.toReversed().map((r) => (
          <option key={r.id} value={r.id}>{runLabel(r)}{r.id === baselineRunId ? ' (baseline)' : ''}</option>
        ))}
      </select>
    </label>
    <Facts result={value.result} />
    <Verdict met={value.result.evaluation === 'pass'} />
    </div>
  );
  const partsA = archlabComponents(a.result);
  const partsB = archlabComponents(b.result);
  return (
    <div data-testid="ab">
      <div className="cards cards-swap">
        {card('a', a)}
        <button type="button" className="icon-button" aria-label="Swap A and B" title="Swap" onClick={onSwap}>
          <ArrowLeftRight aria-hidden size={16} />
        </button>
        {card('b', b)}
      </div>
      <p data-testid="ab-summary">
        {a.id === b.id
          ? 'A and B are the same run.'
          : comparison.differences.length === 0
            ? 'Both runs used identical inputs.'
            : comparison.architectureOnly
              ? 'Only the architecture differs in ways the model uses, so the changes below come from it.'
              : 'The changes below cannot be put down to the architecture alone.'}{' '}
        This compares two predictions. It says nothing about how accurate either one is.
      </p>
      {comparison.limits.length > 0 && (
        <ul className="notice" data-testid="ab-limits">{comparison.limits.map((l) => <li key={l}>{l}</li>)}</ul>
      )}
      {comparison.differences.length > 0 && (
        <ScrollArea label="What changed">
          <table data-testid="ab-differences">
            <caption>What changed</caption>
            <thead><tr><th scope="col">Setting</th><th scope="col">Part</th><th scope="col">A</th><th scope="col">B</th></tr></thead>
            <tbody>
              {comparison.differences.map((d) => (
                <tr key={d.path}>
                  <th scope="row">
                    {SETTINGS[d.path] ?? d.path.split('.').slice(1).join('.').replaceAll('_', ' ')}
                    {!isModeled(d.path) && <span className="muted"> (not modeled)</span>}
                  </th>
                  <td className="muted">{GROUPS[d.group]}</td>
                  <td>{show(d.a)}</td>
                  <td>{show(d.b)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollArea>
      )}
      <PairedBars testId="ab-deltas" caption="Predicted performance" deltas={comparison.deltas} from={{ name: 'A', tone: 'a' }} to={{ name: 'B', tone: 'b' }} />
      {partsA !== null && partsB !== null && <BottleneckEvidence a={partsA} b={partsB} />}
    </div>
  );
}

function BottleneckEvidence({ a, b }: { readonly a: ArchlabComponents; readonly b: ArchlabComponents }) {
  const left = tiers(a);
  const right = tiers(b);
  const cells = (tier: Tier | undefined) => tier === undefined ? <td colSpan={2}>Not present</td> : (
    <>
      <td>
        <span className="busy">
          <LoadBar busy={tier.resource.modeled_busy_fraction} state={loadState(tier.resource)} />
          {formatNumber(tier.resource.modeled_busy_fraction * 100, '%', 1)}
        </span>
      </td>
      <td>
        {formatNumber(tier.resource.mean_queue_length, '', 2)}
        {tier.candidate && <span className="state state-saturated">Likely bottleneck</span>}
      </td>
    </>
  );
  return (
    <div className="evidence">
      <h3>Where the load sits</h3>
      <p data-testid="ab-bottleneck">Likely bottleneck in A: <strong>{bottleneckName(a) ?? 'none found'}</strong>. In B: <strong>{bottleneckName(b) ?? 'none found'}</strong>.</p>
      <ScrollArea label="Resource evidence">
        <table data-testid="ab-resources">
          <caption className="visually-hidden">Resource evidence</caption>
          <thead>
            <tr>
              <th scope="col">Resource</th><th scope="col">A: modeled busy</th><th scope="col">A: mean queue</th>
              <th scope="col">B: modeled busy</th><th scope="col">B: mean queue</th>
            </tr>
          </thead>
          <tbody>
            {left.map((tier, i) => <tr key={tier.name}><th scope="row">{tier.name}</th>{cells(tier)}{cells(right[i])}</tr>)}
          </tbody>
        </table>
      </ScrollArea>
    </div>
  );
}

function ImportedReport({ report }: { readonly report: SharedResult }) {
  const { metrics } = report;
  const warnings = report.result_type === 'measured' ? provenanceWarnings(report) : [];
  const build = report.result_type === 'measured' ? buildIdentity(report) : null;
  const role = evidenceRole(report, KNOWN_RUNS);
  const kind: ResultKind = report.provenance.synthetic_fixture ? 'synthetic' : report.result_type;
  const resources = measuredResources(report);
  return (
    <div className={`card card-${kind}`} data-testid="imported">
      <div className="card-head"><KindTag kind={kind} /><span className="muted">{report.result_type === 'measured' ? 'One run' : 'Imported'}</span></div>
      <h3>
        {report.result_type === 'measured' ? 'Measured' : 'Predicted'} report: {report.experiment.name}
        {report.provenance.synthetic_fixture ? ' (synthetic fixture, not evidence)' : ''}
      </h3>
      <p className="hint">{report.status}, ID {report.result_id}, produced by {report.provenance.engine_version}.</p>
      {build !== null && (
        <p className="hint" data-testid="build-identity">
          {build.kind === 'commit' ? `Build commit: ${build.value}` : `Build source fingerprint: ${build.value}. No commit was recorded, which is normal for a released InfraForge.`}
        </p>
      )}
      {role !== null && <p data-testid="evidence-role"><strong>{EVIDENCE_LABELS[role]}</strong></p>}
      <Facts result={report} />
      {metrics !== null && <Headline metrics={metrics} />}
      {warnings.length > 0 && <ul className="notice" data-testid="provenance-warnings">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      {resources.length > 0 && (
        <ScrollArea label="Measured CPU use">
          <table data-testid="measured-resources">
            <caption>Measured CPU use</caption>
            <thead><tr><th scope="col">Container</th><th scope="col">Mean use of its CPU limit</th><th scope="col">Periods held back by the limit</th></tr></thead>
            <tbody>
              {resources.map((r) => (
                <tr key={r.service}>
                  <th scope="row">{r.service}</th>
                  <td>{formatNumber(r.cpuQuotaPercent, '%', 1)}</td>
                  <td>{formatNumber(r.throttledPercent, '%', 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint table-note">Measured by InfraForge. It is not the same quantity as “modeled busy” in Results.</p>
        </ScrollArea>
      )}
    </div>
  );
}

const TITLES: Readonly<Record<ComparisonKind, string>> = {
  uncalibrated_comparison: 'Uncalibrated comparison',
  in_sample_comparison: 'In-sample comparison',
  calibration_campaign_comparison: 'Calibration-campaign comparison',
  held_out_evaluation: 'Held-out evaluation (one run)',
  observed_data_comparison: 'Comparison with already observed data',
  accuracy_evaluation_candidate: 'Candidate accuracy evaluation',
  architecture_comparison: 'Comparison with an imported prediction',
};

function Measurement({ prediction, report }: { readonly prediction: Run; readonly report: SharedResult }) {
  const comparison = useMemo(() => compareReports(prediction.result, report), [prediction, report]);
  const provenance = new Set(report.result_type === 'measured' ? provenanceWarnings(report) : []);
  return (
    <div data-testid="comparison">
      <h3>{comparison.comparable ? TITLES[comparison.kind] : 'Comparison'} with {runLabel(prediction)}</h3>
      {!comparison.comparable && (
        <div className="notice" data-testid="blocked">
          <strong>Comparison withheld.</strong>
          <ul>{comparison.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      )}
      <ul data-testid="comparison-warnings">
        {comparison.warnings.filter((w) => !provenance.has(w)).map((w) => <li key={w}>{w}</li>)}
      </ul>
      <PairedBars
        testId="deltas" caption="Predicted against the report" deltas={comparison.deltas}
        from={report.result_type === 'measured' ? { name: 'Measured', tone: 'measured' } : { name: 'Imported', tone: 'a' }}
        to={{ name: 'Predicted', tone: 'predicted' }}
      />
    </div>
  );
}
