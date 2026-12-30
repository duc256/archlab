import { useEffect, useRef, type ReactNode } from 'react';
import { Link2, Link2Off, Minus, Plus, Trash2 } from 'lucide-react';
import {
  BALANCER_CPU_MILLICORES, BALANCER_MEMORY_MIB, RESERVED_DB_CONNECTIONS, STAGE_NAMES,
  type Experiment, type ModelProfile, type StageName,
} from '../domain/types.ts';
import { cpuSpec, serviceDurationUs } from '../engine/plan.ts';
import {
  connect, connectBlocked, disconnect, MAX_REPLICAS, nodeTitle, removeNodes, replicas,
  type Canvas, type CanvasNode,
} from '../workspace/canvas.ts';
import type { ArchlabComponents } from '../engine/report.ts';
import type { Scenario } from '../workspace/model.ts';
import { LOAD_LABELS, loadState, resourceName, resourceNode } from '../workspace/resources.ts';
import { linkId, NODE_ICONS, nodeDetail, type CanvasSelection } from './ArchitectureCanvas.tsx';
import { NumberField } from './controls.tsx';
import { experimentLimits, profileLimits, setPath } from './fields.ts';
import { formatNumber } from './format.ts';
import { Help } from './help.tsx';
import { KindTag } from './Metrics.tsx';
import { CalibrationScope, ProfileProvenance } from './ProfileProvenance.tsx';
import { editedProfile, originOf, SUPPLIED_PROFILES, suppliedProfile } from './profiles.ts';

export type InspectorTab = 'component' | 'workload' | 'model';
const TABS: readonly (readonly [InspectorTab, string])[] = [
  ['component', 'Component'], ['workload', 'Workload'], ['model', 'Model'],
];

interface Props {
  readonly scenario: Scenario;
  /** Resource data and number of a run that matches the current inputs. */
  readonly parts: ArchlabComponents | null;
  readonly runNumber: number | null;
  readonly selection: CanvasSelection | null;
  readonly tab: InspectorTab;
  readonly onTab: (tab: InspectorTab) => void;
  readonly onSelect: (selection: CanvasSelection | null) => void;
  readonly onExperiment: (experiment: Experiment) => void;
  readonly onProfile: (profile: ModelProfile) => void;
  readonly onCanvas: (edit: (canvas: Canvas) => Canvas) => void;
  readonly onEditJson: () => void;
}

export function Inspector(props: Props) {
  const { tab, onTab, onEditJson, selection } = props;
  const panel = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  // Choosing, removing or disconnecting something removes the button that was used. Keep the keyboard in the panel.
  useEffect(() => {
    if (hadFocus.current && document.activeElement === document.body) panel.current?.focus();
  }, [selection, props.scenario.canvas]);
  return (
    <aside className="inspector" aria-label="Inspector">
      <div role="tablist" aria-label="Inspector sections" className="tabs">
        {TABS.map(([id, label], index) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls="inspector-panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => {
              onTab(id);
            }}
            onKeyDown={(e) => {
              const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              const next = TABS[(index + step + TABS.length) % TABS.length];
              if (step === 0 || next === undefined) return;
              onTab(next[0]);
              document.getElementById(`tab-${next[0]}`)?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel" id="inspector-panel" aria-labelledby={`tab-${tab}`} className="panel" ref={panel} tabIndex={-1}
        onFocus={() => { hadFocus.current = true; }}
        onBlur={(e) => { hadFocus.current = e.relatedTarget === null; }}
      >
        {tab === 'component' && <ComponentPanel {...props} />}
        {tab === 'workload' && <WorkloadPanel {...props} />}
        {tab === 'model' && <ModelPanel {...props} />}
        <button type="button" className="quiet" onClick={onEditJson}>
          Edit as JSON
        </button>
      </div>
    </aside>
  );
}

function Fixed({ label, children, note }: { readonly label: string; readonly children: ReactNode; readonly note?: string }) {
  return (
    <div className="field">
      <span className="fixed-label">{label}</span>
      <span className="fixed-value">{children}</span>
      {note !== undefined && <p className="hint">{note}</p>}
    </div>
  );
}

const MEMORY_NOTE = 'Not modeled, so it cannot change a prediction. It is exported for InfraForge; change it in the JSON.';

function slotNote(millicores: number): string {
  const { slots } = cpuSpec(millicores);
  const speed = millicores / 1000 / slots;
  return `The model treats this as ${slots} ${slots === 1 ? 'slot' : 'slots'} at ${formatNumber(speed * 100, '%', 0)} of a full CPU${slots === 1 ? '' : ' each'}.`;
}

function ComponentPanel({ scenario, parts, runNumber, selection, onSelect, onExperiment, onCanvas }: Props) {
  const { canvas, experiment } = scenario;
  if (selection?.type === 'link') {
    const link = canvas.links.find((l) => linkId(l.source, l.target) === selection.id);
    if (link !== undefined) {
      const name = (id: string): string => {
        const node = canvas.nodes.find((n) => n.id === id);
        return node === undefined ? id : nodeTitle(node);
      };
      return (
        <>
          <h2>Connection</h2>
          <p>{name(link.source)} sends requests to {name(link.target)}.</p>
          <button
            type="button"
            onClick={() => {
              onSelect(null);
              onCanvas((c) => disconnect(c, [link]));
            }}
          >
            <Link2Off aria-hidden size={15} /> Disconnect
          </button>
        </>
      );
    }
  }
  const node = selection?.type === 'node' ? canvas.nodes.find((n) => n.id === selection.id) : undefined;
  const count = replicas(canvas).length;
  const setReplicas = (value: number): void => {
    onExperiment(setPath(experiment, 'architecture.application.replicas', value));
  };
  const number = (path: string, label: string, unit?: string, help?: ReactNode): ReactNode => (
    <NumberField
      key={path}
      label={label}
      value={pathValue(experiment, path)}
      limits={experimentLimits(path)}
      {...(unit === undefined ? {} : { unit })}
      help={help}
      onChange={(value) => {
        onExperiment(setPath(experiment, path, value));
      }}
    />
  );
  const { application, database } = experiment.architecture;
  const replicaControl = (
    <div className="field">
      <span className="fixed-label" id="replica-label">API replicas</span>
      <span className="stepper" role="group" aria-labelledby="replica-label">
        <button type="button" aria-label="Remove a replica" disabled={count <= 1} onClick={() => { setReplicas(count - 1); }}>
          <Minus aria-hidden size={15} />
        </button>
        <output data-testid="replica-count">{count}</output>
        <button type="button" aria-label="Add a replica" disabled={count >= MAX_REPLICAS} onClick={() => { setReplicas(count + 1); }}>
          <Plus aria-hidden size={15} />
        </button>
      </span>
      <p className="hint">1 to {MAX_REPLICAS}. All replicas share the same settings.</p>
    </div>
  );

  if (node === undefined) {
    return (
      <>
        <h2>Architecture</h2>
        <p>Select a component to configure it.</p>
        {count > 0 && replicaControl}
        <ul className="component-list">
          {canvas.nodes.map((n) => {
            const Icon = NODE_ICONS[n.kind];
            return (
              <li key={n.id}>
                <button type="button" className={`infra-${n.kind}`} onClick={() => { onSelect({ type: 'node', id: n.id }); }}>
                  <Icon aria-hidden size={16} />
                  <span>{nodeTitle(n)}</span>
                  <span className="muted">{nodeDetail(n.kind, experiment)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </>
    );
  }
  return (
    <>
      <h2>{nodeTitle(node)}</h2>
      {parts !== null && runNumber !== null && <NodeLoadPanel parts={parts} node={node} runNumber={runNumber} />}
      {node.kind === 'traffic' && (
        <>
          <p>A fixed group of users. Each one sends a request, waits for it to end, pauses, and repeats.</p>
          {number('workload.virtual_users', 'Virtual users')}
          <Help topic="users" />
          <p className="hint">Timing and requirements are under Workload.</p>
        </>
      )}
      {node.kind === 'balancer' && (
        <>
          <p>Sends requests to the replicas in turn. The shared contract fixes its size, so it cannot be changed.</p>
          <Fixed label="CPU limit (fixed)" note={slotNote(BALANCER_CPU_MILLICORES)}>{BALANCER_CPU_MILLICORES}m</Fixed>
          <Fixed label="Memory limit (fixed)" note="Not modeled.">{BALANCER_MEMORY_MIB} MiB</Fixed>
          <p className="hint">Every request visits the balancer twice, once in each direction.</p>
        </>
      )}
      {node.kind === 'api' && (
        <>
          {replicaControl}
          {number('architecture.application.cpu_millicores', 'CPU limit per replica', 'm', slotNote(application.cpu_millicores))}
          {number('architecture.application.db_pool_size', 'Database connections per replica', undefined,
            `${application.replicas} × ${application.db_pool_size} = ${application.replicas * application.db_pool_size} connections, of ${database.max_connections - RESERVED_DB_CONNECTIONS} available.`)}
          <Fixed label="Memory limit per replica" note={MEMORY_NOTE}>{application.memory_mib} MiB</Fixed>
        </>
      )}
      {node.kind === 'database' && (
        <>
          {number('architecture.database.cpu_millicores', 'CPU limit', 'm', slotNote(database.cpu_millicores))}
          {number('architecture.database.max_connections', 'Maximum connections', undefined,
            `Limits how many pool connections are allowed (${RESERVED_DB_CONNECTIONS} are reserved). It does not change request timing.`)}
          <Fixed label="Memory limit" note={MEMORY_NOTE}>{database.memory_mib} MiB</Fixed>
        </>
      )}
      <Connections canvas={canvas} node={node} onCanvas={onCanvas} />
      <button
        type="button"
        className="danger"
        onClick={() => {
          onSelect(null);
          onCanvas((c) => removeNodes(c, [node.id]));
        }}
      >
        <Trash2 aria-hidden size={15} /> Remove from canvas
      </button>
    </>
  );
}

/** What the run on screen recorded for this component. */
function NodeLoadPanel({ parts, node, runNumber }: { readonly parts: ArchlabComponents; readonly node: CanvasNode; readonly runNumber: number }) {
  const resources = parts.resources.filter((r) => resourceNode(r.id) === node.id);
  if (resources.length === 0) return null;
  return (
    <div className="node-load" data-testid="node-load">
      <p className="node-load-head"><KindTag kind="predicted" /> Run {runNumber}</p>
      {resources.map((r) => (
        <div key={r.id}>
          <strong>{resourceName(r.id)}</strong>
          <span className={`state state-${loadState(r)}`}>{parts.bottleneck.candidates.includes(r.id) ? 'Likely bottleneck' : LOAD_LABELS[loadState(r)]}</span>
          <span className="muted">
            Modeled busy {formatNumber(r.modeled_busy_fraction * 100, '%', 1)}, mean queue {formatNumber(r.mean_queue_length, '', 1)},
            longest wait {formatNumber(r.max_wait_ms, 'ms', 2)}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Connect and disconnect without dragging. */
function Connections({ canvas, node, onCanvas }: { readonly canvas: Canvas; readonly node: CanvasNode; readonly onCanvas: Props['onCanvas'] }) {
  const existing = canvas.links.filter((l) => l.source === node.id || l.target === node.id);
  const possible = canvas.nodes
    .flatMap((other) => [
      { source: node.id, target: other.id, other },
      { source: other.id, target: node.id, other },
    ])
    .filter(({ source, target }) => connectBlocked(canvas, source, target) === null);
  const title = (id: string): string => nodeTitle(canvas.nodes.find((n) => n.id === id) ?? node);
  return (
    <div className="connections">
      <h3>Connections</h3>
      <ul>
        {existing.map((l) => {
          const other = title(l.source === node.id ? l.target : l.source);
          return (
            <li key={linkId(l.source, l.target)}>
              <span>{l.source === node.id ? `To ${other}` : `From ${other}`}</span>
              <button type="button" className="icon-button" aria-label={`Disconnect ${other}`} title="Disconnect" onClick={() => { onCanvas((c) => disconnect(c, [l])); }}>
                <Link2Off aria-hidden size={15} />
              </button>
            </li>
          );
        })}
        {possible.map(({ source, target, other }) => (
          <li key={linkId(source, target)}>
            <span className="muted">{nodeTitle(other)}</span>
            <button type="button" onClick={() => { onCanvas((c) => connect(c, source, target)); }}>
              <Link2 aria-hidden size={15} /> Connect
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function pathValue(root: object, path: string): number {
  return path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], root) as number;
}

function WorkloadPanel({ scenario, onExperiment }: Props) {
  const { experiment } = scenario;
  const number = (path: string, label: string, unit?: string, help?: string): ReactNode => (
    <NumberField
      key={`${scenario.id}/${path}`}
      label={label}
      value={pathValue(experiment, path)}
      limits={experimentLimits(path)}
      {...(unit === undefined ? {} : { unit })}
      {...(help === undefined ? {} : { help })}
      onChange={(value) => {
        onExperiment(setPath(experiment, path, value));
      }}
    />
  );
  return (
    <>
      <h2>Traffic</h2>
      {number('workload.virtual_users', 'Virtual users', undefined, 'All users send their first request at time zero.')}
      <Help topic="users" />
      {number('workload.think_time_ms', 'Think time', 'ms', 'Pause between the end of one request and the next.')}
      {number('workload.request_timeout_ms', 'Request timeout', 'ms', 'Slower requests fail. They are not retried.')}
      <h2>Timing</h2>
      {number('workload.warmup_seconds', 'Warm-up', 's', 'Simulated first, but left out of latency and error results.')}
      {number('workload.duration_seconds', 'Measurement', 's')}
      <h2>Requirements</h2>
      <p>Checked after the run. They do not affect the simulation.</p>
      {number('success_criteria.min_throughput_rps', 'Minimum throughput', 'requests/s')}
      {number('success_criteria.max_p95_latency_ms', 'Maximum p95 latency', 'ms')}
      {number('success_criteria.max_error_rate_percent', 'Maximum error rate', '%')}
      <h2>Dataset and seed</h2>
      <p>
        These choose which products are requested, and must match for a comparison with InfraForge. Every product costs the
        same in this model, so they do not change predicted performance.
      </p>
      {number('workload.seed', 'Workload seed')}
      {number('dataset.product_count', 'Products')}
      {number('dataset.seed', 'Dataset seed')}
    </>
  );
}

const STAGES: Readonly<Record<StageName, readonly [string, string]>> = {
  balancer_ingress: ['Load balancer, request', 'Receiving a request and choosing a replica.'],
  api_pre: ['API, before the query', 'Work before asking for a database connection.'],
  database: ['PostgreSQL query', 'Work while holding one pool connection.'],
  api_post: ['API, after the query', 'Building the response.'],
  balancer_egress: ['Load balancer, response', 'Passing the response back.'],
};

function ModelPanel({ scenario, onProfile }: Props) {
  const { profile, experiment } = scenario;
  const supplied = suppliedProfile(profile);
  const change = (next: ModelProfile): void => { onProfile(editedProfile(next)); };
  const { application, database } = experiment.architecture;
  const millicores: Readonly<Record<StageName, number>> = {
    balancer_ingress: BALANCER_CPU_MILLICORES, api_pre: application.cpu_millicores, database: database.cpu_millicores,
    api_post: application.cpu_millicores, balancer_egress: BALANCER_CPU_MILLICORES,
  };
  const wallTime = (stage: StageName): string => {
    const cpu = millicores[stage];
    const demand = profile.stages[stage].mean_cpu_us;
    return cpu >= 250 && demand >= 1 ? `Takes about ${formatNumber(serviceDurationUs(cpuSpec(cpu), demand))} µs at the current CPU limit.` : '';
  };
  return (
    <>
      <h2>Model assumptions</h2>
      <p>These are assumptions about the software, not settings of the infrastructure.</p>
      <label className="stacked">
        Model profile
        <select
          value={supplied?.profile.profile_id ?? ''}
          onChange={(e) => {
            const next = SUPPLIED_PROFILES.find((s) => s.profile.profile_id === e.target.value);
            if (next !== undefined) onProfile(next.profile);
          }}
        >
          {supplied === null && <option value="">Custom</option>}
          {SUPPLIED_PROFILES.map((s) => <option key={s.profile.profile_id} value={s.profile.profile_id}>{s.title}</option>)}
        </select>
      </label>
      <Fixed label="Profile ID">{profile.profile_id}</Fixed>
      <ProfileProvenance profile={profile} />
      <CalibrationScope profile={profile} experiment={experiment} />
      {supplied === null && (
        <button type="button" onClick={() => { onProfile(originOf(profile).profile); }}>
          Restore supplied profile
        </button>
      )}
      <h2>CPU work per request</h2>
      <Help topic="demand" />
      <p>
        CPU time each step needs on one full CPU. A smaller CPU limit makes the same work take longer. “Fixed” uses the same
        amount every time; “exponential” varies around the mean, with occasional long steps.
      </p>
      {STAGE_NAMES.map((stage) => (
        <fieldset key={stage}>
          <legend>{STAGES[stage][0]}</legend>
          <p className="hint">{STAGES[stage][1]} {wallTime(stage)}</p>
          <NumberField
            label="Mean CPU work"
            unit="µs"
            value={profile.stages[stage].mean_cpu_us}
            limits={profileLimits(`stages.${stage}.mean_cpu_us`)}
            onChange={(value) => { change(setPath(profile, `stages.${stage}.mean_cpu_us`, value)); }}
          />
          <label className="field">
            <span>Distribution</span>
            <select
              value={profile.stages[stage].distribution}
              onChange={(e) => { change(setPath(profile, `stages.${stage}.distribution`, e.target.value)); }}
            >
              <option value="fixed">Fixed</option>
              <option value="exponential">Exponential</option>
            </select>
          </label>
        </fieldset>
      ))}
      <h2>Network delays</h2>
      <p>One-way delay, added each time a request or response crosses a link. Links never queue.</p>
      <NumberField label="Users to load balancer" unit="µs" value={profile.links.host_one_way_us} limits={profileLimits('links.host_one_way_us')}
        onChange={(value) => { change(setPath(profile, 'links.host_one_way_us', value)); }} />
      <NumberField label="Between services" unit="µs" value={profile.links.internal_one_way_us} limits={profileLimits('links.internal_one_way_us')}
        onChange={(value) => { change(setPath(profile, 'links.internal_one_way_us', value)); }} />
      <h2>Randomness</h2>
      <NumberField label="Service seed" value={profile.service_seed} limits={profileLimits('service_seed')}
        help="Only matters for exponential steps. The same seed always repeats the same run."
        onChange={(value) => { change(setPath(profile, 'service_seed', value)); }} />
      <h2>Known limitations</h2>
      <ul>
        {profile.limitations.map((text) => <li key={text}>{text}</li>)}
      </ul>
    </>
  );
}
