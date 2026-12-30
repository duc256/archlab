import { Flag } from 'lucide-react';
import type { Experiment } from '../domain/types.ts';
import type { ArchlabComponents } from '../engine/report.ts';
import { nodeTitle, type Canvas, type NodeKind } from '../workspace/canvas.ts';
import { NODE_ICONS, nodeDetail, nodeLoad } from './ArchitectureCanvas.tsx';
import { formatNumber } from './format.ts';

const ORDER: readonly NodeKind[] = ['traffic', 'balancer', 'api', 'database'];

interface Props {
  readonly canvas: Canvas;
  readonly experiment: Experiment;
  readonly parts: ArchlabComponents | null;
  readonly onPick: (id: string) => void;
}

/** The architecture as text, in the order requests flow. Shown on narrow screens, where the canvas is too small to read. */
export function ArchitectureList({ canvas, experiment, parts, onPick }: Props) {
  const nodes = canvas.nodes.toSorted((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  return (
    <section className="architecture-list" aria-labelledby="architecture-list-heading" data-testid="architecture-list">
      <h2 id="architecture-list-heading">Architecture as a list</h2>
      <ol>
        {nodes.map((n) => {
          const Icon = NODE_ICONS[n.kind];
          const targets = canvas.links.filter((l) => l.source === n.id)
            .map((l) => canvas.nodes.find((t) => t.id === l.target)).filter((t) => t !== undefined);
          const load = nodeLoad(parts, n.id);
          return (
            <li key={n.id}>
              <button type="button" className={`infra-${n.kind}`} onClick={() => { onPick(n.id); }}>
                <Icon aria-hidden size={18} />
                <span>
                  <strong>{nodeTitle(n)}</strong>
                  <span>{nodeDetail(n.kind, experiment)}</span>
                  {load !== null && <span>Modeled busy {formatNumber(load.busy * 100, '%', 1)}, mean queue {formatNumber(load.queue, '', 1)}</span>}
                  {load?.bottleneck === true && <span className="unmet"><Flag aria-hidden size={12} /> Likely bottleneck</span>}
                  {n.kind !== 'database' && (
                    <span>{targets.length === 0 ? 'Not connected to anything yet' : `Sends requests to ${targets.map(nodeTitle).join(', ')}`}</span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
