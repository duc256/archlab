import type { ArchlabComponents } from '../engine/report.ts';
import type { ResourceReport } from '../engine/simulation.ts';

/** Names, states and groups for the engine's resource reports. Everything here only describes recorded values. */

/** The thresholds of the engine's own bottleneck heuristic (src/engine/bottleneck.ts). */
export const BUSY_THRESHOLD = 0.85;
export const QUEUE_THRESHOLD = 1;

export type LoadState = 'normal' | 'busy' | 'queueing' | 'saturated';
export const LOAD_LABELS: Readonly<Record<LoadState, string>> = {
  normal: 'Normal', busy: 'Busy', queueing: 'Queueing', saturated: 'Saturated',
};

export function loadState({ modeled_busy_fraction: busy, mean_queue_length: queue }: Pick<ResourceReport, 'modeled_busy_fraction' | 'mean_queue_length'>): LoadState {
  if (busy >= BUSY_THRESHOLD) return queue >= QUEUE_THRESHOLD ? 'saturated' : 'busy';
  return queue >= QUEUE_THRESHOLD ? 'queueing' : 'normal';
}

export function resourceName(id: string): string {
  if (id === 'balancer') return 'Load balancer CPU';
  if (id === 'db') return 'PostgreSQL CPU';
  const replica = id.replace('api-', '').replace('.pool', '');
  return id.endsWith('.pool') ? `API replica ${replica} connections` : `API replica ${replica} CPU`;
}

/** The component on the canvas that a resource belongs to. */
export const resourceNode = (id: string): string => id.replace('.pool', '');

/** The likely bottleneck in words, or null when the engine names none. */
export function bottleneckName({ bottleneck, resources }: Pick<ArchlabComponents, 'bottleneck' | 'resources'>): string | null {
  const { candidates } = bottleneck;
  if (candidates.length === 0) return null;
  // Replicas share their load evenly, so several of them at once are one finding.
  const everyReplica = (suffix: string): boolean => {
    const all = resources.filter((r) => r.id.startsWith('api-') && r.id.endsWith('.pool') === (suffix !== ''));
    return all.length > 1 && candidates.length === all.length && all.every((r) => candidates.includes(r.id));
  };
  if (everyReplica('')) return 'CPU of every API replica';
  if (everyReplica('.pool')) return 'Connections of every API replica';
  return candidates.map(resourceName).join(', ');
}

export interface Tier {
  readonly name: string;
  readonly resource: ResourceReport;
  readonly candidate: boolean;
}

/** One row per kind of resource, so runs with different replica counts can stand side by side. */
export function tiers({ bottleneck, resources }: Pick<ArchlabComponents, 'bottleneck' | 'resources'>): readonly Tier[] {
  const groups: readonly (readonly [string, (id: string) => boolean])[] = [
    ['Load balancer CPU', (id) => id === 'balancer'],
    ['API CPU, busiest replica', (id) => /^api-\d+$/.test(id)],
    ['API connections, busiest replica', (id) => id.endsWith('.pool')],
    ['PostgreSQL CPU', (id) => id === 'db'],
  ];
  return groups.flatMap(([name, belongs]) => {
    const [resource] = resources.filter((r) => belongs(r.id))
      .toSorted((a, b) => b.modeled_busy_fraction - a.modeled_busy_fraction || b.mean_queue_length - a.mean_queue_length);
    if (resource === undefined) return [];
    return [{ name, resource, candidate: bottleneck.candidates.some(belongs) }];
  });
}
