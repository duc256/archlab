import { useMemo, useState, type DragEvent } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type SelectionChange,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { Database, Flag, LayoutGrid, Redo2, Server, Split, Undo2, Users, type LucideIcon } from 'lucide-react';
import { BALANCER_CPU_MILLICORES, type Experiment } from '../domain/types.ts';
import type { ArchlabComponents } from '../engine/report.ts';
import {
  addBlocked, addNode, applyFix, autoLayout, canvasIssues, connect, connectBlocked, disconnect, moveNode,
  NODE_HEIGHT, NODE_WIDTH, nodeTitle, removeNodes, type Canvas, type NodeKind,
} from '../workspace/canvas.ts';
import { loadState, resourceNode, type LoadState } from '../workspace/resources.ts';
import { draggedKind } from './dragging.ts';
import { formatNumber } from './format.ts';
import type { PlaybackClock } from './playbackClock.ts';
import { PlaybackLayer } from './PlaybackLayer.tsx';
import { useNarrow } from './useNarrow.ts';

export const NODE_ICONS: Readonly<Record<NodeKind, LucideIcon>> = {
  traffic: Users,
  balancer: Split,
  api: Server,
  database: Database,
};

interface InfraData extends Record<string, unknown> {
  readonly kind: NodeKind;
  readonly title: string;
  readonly detail: string;
  /** Recorded load of this component in the run on screen, or null. */
  readonly load: NodeLoad | null;
}
interface NodeLoad {
  readonly busy: number;
  readonly queue: number;
  readonly state: LoadState;
  readonly bottleneck: boolean;
}
type InfraNodeType = Node<InfraData, 'infra'>;

function InfraNode({ data }: NodeProps<InfraNodeType>) {
  const Icon = NODE_ICONS[data.kind];
  return (
    <div className={`infra infra-${data.kind}${data.load?.bottleneck === true ? ' is-bottleneck' : ''}`}>
      {data.kind !== 'traffic' && <Handle type="target" position={Position.Left} />}
      <span className="infra-icon">
        <Icon aria-hidden size={18} />
      </span>
      <span className="infra-text">
        <strong>{data.title}</strong>
        <span>{data.detail}</span>
        {data.load !== null && (
          <>
            <span className="infra-busy">Modeled busy {formatNumber(data.load.busy * 100, '%', 1)}</span>
            <span className="infra-busy">Mean queue {formatNumber(data.load.queue, '', 1)}</span>
          </>
        )}
      </span>
      {data.load !== null && <LoadBar busy={data.load.busy} state={data.load.state} />}
      {data.load?.bottleneck === true && <span className="infra-flag"><Flag aria-hidden size={11} /> Likely bottleneck</span>}
      {data.kind !== 'database' && <Handle type="source" position={Position.Right} />}
    </div>
  );
}
const nodeTypes = { infra: InfraNode };

/** The share of time a resource was busy. Its colour repeats the state that is also given in words or numbers nearby. */
export function LoadBar({ busy, state }: { readonly busy: number; readonly state: LoadState }) {
  return (
    <svg className={`load-bar load-${state}`} viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden>
      <rect width={100} height={4} className="load-track" />
      <rect width={Math.min(100, busy * 100)} height={4} className="load-fill" />
    </svg>
  );
}

export function nodeLoad(parts: ArchlabComponents | null, id: string): NodeLoad | null {
  const resource = parts?.resources.find((r) => r.id === id);
  if (parts === null || resource === undefined) return null;
  return {
    busy: resource.modeled_busy_fraction, queue: resource.mean_queue_length, state: loadState(resource),
    // A full connection pool belongs to its replica.
    bottleneck: parts.bottleneck.candidates.some((c) => resourceNode(c) === id),
  };
}

export function nodeDetail(kind: NodeKind, { architecture, workload }: Experiment): string {
  switch (kind) {
    case 'traffic':
      return `${formatNumber(workload.virtual_users)} users`;
    case 'balancer':
      return `Round robin, ${BALANCER_CPU_MILLICORES}m CPU`;
    case 'api':
      return `${architecture.application.cpu_millicores}m CPU, pool ${architecture.application.db_pool_size}`;
    case 'database':
      return `${architecture.database.cpu_millicores}m CPU`;
  }
}

export interface CanvasSelection {
  readonly type: 'node' | 'link';
  readonly id: string;
}
export const linkId = (source: string, target: string): string => `${source}>${target}`;

interface Props {
  readonly canvas: Canvas;
  readonly experiment: Experiment;
  readonly experimentErrors: readonly string[];
  /** Resource data of a run that matches the current inputs. */
  readonly parts: ArchlabComponents | null;
  readonly selection: CanvasSelection | null;
  readonly clock: PlaybackClock | null;
  readonly onSelect: (selection: CanvasSelection | null) => void;
  /** Edits with the same group are undone together, until onEditEnd. */
  readonly onEdit: (edit: (canvas: Canvas) => Canvas, group?: string) => void;
  readonly onEditEnd: () => void;
  /** Null when there is nothing to undo or redo. */
  readonly onUndo: (() => void) | null;
  readonly onRedo: (() => void) | null;
  readonly onRejected: (message: string) => void;
}

export function ArchitectureCanvas({
  canvas, experiment, experimentErrors, parts, selection, clock, onSelect, onEdit, onEditEnd, onUndo, onRedo, onRejected,
}: Props) {
  const narrow = useNarrow();
  const { screenToFlowPosition, fitView } = useReactFlow();
  const [dropping, setDropping] = useState(false);
  const issues = canvasIssues(canvas);

  const nodes = useMemo(
    () =>
      canvas.nodes.map((n): InfraNodeType => ({
        id: n.id,
        type: 'infra',
        position: { x: n.x, y: n.y },
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        selected: selection?.type === 'node' && selection.id === n.id,
        ariaLabel: `${nodeTitle(n)}, ${nodeDetail(n.kind, experiment)}${nodeLoad(parts, n.id)?.bottleneck === true ? ', likely bottleneck' : ''}`,
        data: {
          kind: n.kind,
          title: nodeTitle(n),
          detail: nodeDetail(n.kind, experiment),
          load: nodeLoad(parts, n.id),
        },
      })),
    [canvas.nodes, experiment, parts, selection],
  );
  const edges = useMemo(
    () =>
      canvas.links.map((l): Edge => {
        const id = linkId(l.source, l.target);
        return {
          id, source: l.source, target: l.target,
          selected: selection?.type === 'link' && selection.id === id,
          ariaLabel: `Connection from ${l.source} to ${l.target}`,
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
        };
      }),
    [canvas.links, selection],
  );

  /** React Flow reports both what became selected and what stopped being selected. */
  const select = (type: CanvasSelection['type'], changes: readonly SelectionChange[]): void => {
    const added = changes.find((c) => c.selected);
    if (added !== undefined) onSelect({ type, id: added.id });
    else if (changes.some((c) => selection?.type === type && c.id === selection.id)) onSelect(null);
  };

  const drop = (e: DragEvent): void => {
    e.preventDefault();
    setDropping(false);
    const kind = draggedKind();
    if (kind === null) return;
    const blocked = addBlocked(canvas, kind);
    if (blocked !== null) {
      onRejected(blocked);
      return;
    }
    const at = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    onEdit((c) => addNode(c, kind, { x: at.x - NODE_WIDTH / 2, y: at.y - NODE_HEIGHT / 2 }));
  };

  return (
    <div className={dropping ? 'canvas dropping' : 'canvas'} data-testid="canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        forceColorMode="dark"
        fitView
        fitViewOptions={{ padding: '5%', maxZoom: 1.25 }}
        minZoom={0.25}
        maxZoom={2}
        multiSelectionKeyCode={null}
        selectionKeyCode={null}
        deleteKeyCode={['Delete', 'Backspace']}
        onNodesChange={(changes) => {
          for (const { id, position } of changes.getByType('position')) {
            if (position !== undefined) onEdit((c) => moveNode(c, id, position.x, position.y), `move:${id}`);
          }
          select('node', changes.getByType('select'));
        }}
        onNodeDragStop={onEditEnd}
        onEdgesChange={(changes) => {
          select('link', changes.getByType('select'));
        }}
        onDelete={(deleted) => {
          onSelect(null);
          // Links first: removing a replica renumbers the ones after it.
          onEdit((c) => removeNodes(disconnect(c, deleted.edges), deleted.nodes.map((n) => n.id)));
        }}
        isValidConnection={(c) => connectBlocked(canvas, c.source, c.target) === null}
        onConnect={(c) => {
          onEdit((current) => connect(current, c.source, c.target));
        }}
        onConnectEnd={(_, state) => {
          if (state.isValid === true || state.fromNode === null || state.toNode === null) return;
          const reversed = state.fromHandle.type === 'target';
          const source = reversed ? state.toNode.id : state.fromNode.id;
          const target = reversed ? state.fromNode.id : state.toNode.id;
          const blocked = connectBlocked(canvas, source, target);
          if (blocked !== null) onRejected(blocked);
        }}
        onDragOver={(e) => {
          if (draggedKind() === null) return;
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => {
          setDropping(false);
        }}
        onDrop={drop}
      >
        <Background gap={24} size={1.2} />
        <Controls orientation={narrow ? 'horizontal' : 'vertical'} showInteractive={false} position="top-right" />
        {clock !== null && <PlaybackLayer canvas={canvas} clock={clock} />}
      </ReactFlow>
      <div className="canvas-tools">
      <button
        type="button"
        onClick={() => {
          onEdit((c) => {
            const tidy = autoLayout(Math.max(1, c.nodes.filter((n) => n.kind === 'api').length));
            return { ...c, nodes: c.nodes.map((n) => ({ ...n, ...tidyPosition(tidy, n.id) })) };
          });
          setTimeout(() => void fitView({ padding: '5%', maxZoom: 1.25 }), 50);
        }}
      >
        <LayoutGrid aria-hidden size={15} /> Tidy layout
      </button>
      {/* aria-disabled, so that undoing the last edit does not take the keyboard focus away. */}
      <button type="button" className="icon-button" aria-label="Undo" title="Undo an architecture edit (Ctrl+Z)" aria-disabled={onUndo === null} onClick={() => { onUndo?.(); }}>
        <Undo2 aria-hidden size={16} />
      </button>
      <button type="button" className="icon-button" aria-label="Redo" title="Redo (Ctrl+Y)" aria-disabled={onRedo === null} onClick={() => { onRedo?.(); }}>
        <Redo2 aria-hidden size={16} />
      </button>
      </div>
      {(issues.length > 0 || experimentErrors.length > 0) && (
        <div className="problems" role="region" aria-label="Problems" data-testid="problems">
          <strong>Fix these before running</strong>
          <ul>
            {issues.map((issue) => (
              <li key={issue.message}>
                <span>{issue.message}</span>
                <button
                  type="button"
                  onClick={() => {
                    onEdit((c) => applyFix(c, issue.fix));
                  }}
                >
                  {issue.fixLabel}
                </button>
              </li>
            ))}
            {experimentErrors.map((error) => (
              <li key={error}>
                <span>{error}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function tidyPosition(tidy: Canvas, id: string): { x: number; y: number } | null {
  const node = tidy.nodes.find((n) => n.id === id);
  return node === undefined ? null : { x: node.x, y: node.y };
}
