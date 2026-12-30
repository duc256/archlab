import { useState } from 'react';
import { Copy, Download, FolderOpen, GripVertical, Plus, Save, Trash2 } from 'lucide-react';
import { addBlocked, NODE_LABELS, type Canvas, type NodeKind } from '../workspace/canvas.ts';
import type { Scenario } from '../workspace/model.ts';
import { NODE_ICONS } from './ArchitectureCanvas.tsx';
import { FileButton } from './controls.tsx';
import { setDraggedKind } from './dragging.ts';
import { formatNumber } from './format.ts';
import { APP_VERSION } from './version.ts';

const KINDS: readonly NodeKind[] = ['traffic', 'balancer', 'api', 'database'];

interface Props {
  readonly scenarios: readonly Scenario[];
  readonly active: Scenario;
  readonly onSelect: (id: string) => void;
  readonly onNew: () => void;
  readonly onDuplicate: () => void;
  readonly onRemove: () => void;
  readonly onAdd: (kind: NodeKind) => void;
  readonly onOpen: (text: string, fileName: string) => void;
  readonly onError: (message: string) => void;
  readonly onSaveFile: () => void;
  readonly onAbout: () => void;
  readonly onExportExperiment: (() => void) | null;
}

export function Sidebar(props: Props) {
  const { scenarios, active, onSelect, onNew, onDuplicate, onOpen, onError, onSaveFile, onExportExperiment } = props;
  return (
    <nav className="sidebar" aria-label="Workspace">
      <section aria-labelledby="scenarios-heading">
        <h2 id="scenarios-heading">Scenarios</h2>
        <ul className="scenarios" data-testid="scenarios">
          {scenarios.map(({ id, experiment }) => (
            <li key={id}>
              <button type="button" aria-current={id === active.id} onClick={() => { onSelect(id); }}>
                <span>{experiment.name}</span>
                <span className="muted">
                  {formatNumber(experiment.workload.virtual_users)} users, {experiment.architecture.application.replicas}{' '}
                  {experiment.architecture.application.replicas === 1 ? 'replica' : 'replicas'}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="button-list">
          <button type="button" onClick={onNew}><Plus aria-hidden size={15} /> New from example</button>
          <button type="button" onClick={onDuplicate}><Copy aria-hidden size={15} /> Duplicate</button>
          {scenarios.length > 1 && <RemoveButton key={active.id} onRemove={props.onRemove} />}
        </div>
      </section>
      <Palette canvas={active.canvas} onAdd={props.onAdd} />
      <section aria-labelledby="files-heading">
        <h2 id="files-heading">Files</h2>
        <div className="button-list">
          <FileButton label="Open file" icon={<FolderOpen aria-hidden size={15} />} onText={onOpen} onError={onError} />
          <button type="button" onClick={onSaveFile}><Save aria-hidden size={15} /> Export workspace</button>
          <button type="button" disabled={onExportExperiment === null} onClick={() => { onExportExperiment?.(); }}>
            <Download aria-hidden size={15} /> Export experiment
          </button>
        </div>
        <p className="hint">Open accepts workspaces and experiments. It adds to your work and replaces nothing.</p>
      </section>
      <button type="button" className="quiet about-button" onClick={props.onAbout}>About ArchLab {APP_VERSION}</button>
    </nav>
  );
}

function Palette({ canvas, onAdd }: { readonly canvas: Canvas; readonly onAdd: (kind: NodeKind) => void }) {
  return (
    <section aria-labelledby="palette-heading">
      <h2 id="palette-heading">Components</h2>
      <ul className="palette" data-testid="palette">
        {KINDS.map((kind) => {
          const Icon = NODE_ICONS[kind];
          const blocked = addBlocked(canvas, kind);
          return (
            <li key={kind}>
              <button
                type="button"
                className={`infra-${kind}`}
                disabled={blocked !== null}
                title={blocked ?? 'Click to add, or drag onto the canvas'}
                draggable={blocked === null}
                onDragStart={(e) => {
                  setDraggedKind(kind);
                  e.dataTransfer.setData('text/plain', NODE_LABELS[kind]);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onDragEnd={() => { setDraggedKind(null); }}
                onClick={() => { onAdd(kind); }}
              >
                <Icon aria-hidden size={16} />
                <span>{NODE_LABELS[kind]}</span>
                {blocked === null ? <GripVertical aria-hidden size={14} /> : <span className="muted">{kind === 'api' ? 'max 6' : 'added'}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Two clicks, so a scenario cannot be deleted by accident. */
function RemoveButton({ onRemove }: { readonly onRemove: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      className={armed ? 'danger' : undefined}
      onBlur={() => { setArmed(false); }}
      onClick={() => {
        if (armed) onRemove();
        else setArmed(true);
      }}
    >
      <Trash2 aria-hidden size={15} /> {armed ? 'Click again to delete' : 'Delete scenario'}
    </button>
  );
}
