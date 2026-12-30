import type { SharedResult } from './types.ts';

export interface MeasuredResource {
  readonly service: string;
  readonly cpuQuotaPercent: number;
  /** Share of CPU quota periods in which the container was held back. */
  readonly throttledPercent: number | null;
}

const at = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;

/** CPU readings from InfraForge's optional observability data. Empty when absent or unreadable. */
export function measuredResources(report: SharedResult): readonly MeasuredResource[] {
  const observability = at(report.components, 'observability');
  if (report.result_type !== 'measured' || at(observability, 'version') !== 'infraforge-observability-v1') return [];
  const services = at(observability, 'services');
  if (typeof services !== 'object' || services === null) return [];
  return Object.entries(services).flatMap(([service, data]: [string, unknown]) => {
    const cpu = at(at(data, 'cpu'), 'mean_quota_percent');
    const throttled = at(at(data, 'cpu_throttling'), 'throttled_periods_percent');
    return typeof cpu === 'number' ? [{ service, cpuQuotaPercent: cpu, throttledPercent: typeof throttled === 'number' ? throttled : null }] : [];
  });
}
