import type { MetricDelta } from '../domain/compatibility.ts';
import type { Metrics } from '../domain/types.ts';
import { ScrollArea } from './controls.tsx';
import { formatNumber, formatSigned } from './format.ts';

export const METRICS: Readonly<Record<keyof Metrics, readonly [string, string]>> = {
  successful_throughput_rps: ['Throughput', 'requests/s'],
  p50_latency_ms: ['p50 latency', 'ms'],
  p95_latency_ms: ['p95 latency', 'ms'],
  p99_latency_ms: ['p99 latency', 'ms'],
  error_rate_percent: ['Error rate', '%'],
};
/** Metrics that share a unit share a scale, so that their bars can be compared with each other. */
const GROUPS: readonly (readonly (keyof Metrics)[])[] = [
  ['successful_throughput_rps'], ['p50_latency_ms', 'p95_latency_ms', 'p99_latency_ms'], ['error_rate_percent'],
];

export interface Side {
  readonly name: string;
  readonly tone: 'a' | 'b' | 'predicted' | 'measured';
}
interface Props {
  readonly testId: string;
  readonly caption: string;
  readonly deltas: readonly MetricDelta[];
  /** The side that changes are measured from. */
  readonly from: Side;
  readonly to: Side;
}

const changeUnit = (unit: string): string => (unit === '%' ? 'percentage points' : unit);

/** Each metric as a pair of bars with the change beside it, and the exact values as a table. */
export function PairedBars({ testId, caption, deltas, from, to }: Props) {
  if (deltas.length === 0) return null;
  const at = (metric: keyof Metrics): MetricDelta | undefined => deltas.find((d) => d.metric === metric);
  return (
    <div className="pairs">
      <h3>{caption}</h3>
      {GROUPS.map((group) => {
        const rows = group.map(at).filter((d) => d !== undefined);
        const top = Math.max(...rows.flatMap((d) => [d.reference ?? 0, d.predicted ?? 0]));
        return rows.map((d) => {
          const [label, unit] = METRICS[d.metric];
          const bar = (side: Side, value: number | null) => (
            <div className="pair-bar">
              <span className="pair-side">{side.name}</span>
              <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden>
                {value !== null && value > 0 && <rect className={`fill-${side.tone}`} width={Math.max(0.4, (100 * value) / top)} height={10} />}
              </svg>
              <span className="pair-value">{formatNumber(value, unit)}</span>
            </div>
          );
          return (
            <div className="pair" key={d.metric}>
              <strong>{label}</strong>
              <div>{bar(from, d.reference)}{bar(to, d.predicted)}</div>
              <div className="pair-change">
                <strong>{formatSigned(d.absolute, changeUnit(unit))}</strong>
                <span>{d.relativePercent === null ? 'No relative change' : formatSigned(d.relativePercent, '%', 1)}</span>
              </div>
            </div>
          );
        });
      })}
      <p className="hint">Changes are {to.name} minus {from.name}. Bars start at zero. The three latency rows share one scale.</p>
      <details>
        <summary>{caption} as a table</summary>
        <ScrollArea label={caption}>
          <table data-testid={testId}>
            <caption className="visually-hidden">{caption}</caption>
            <thead>
              <tr>
                <th scope="col">Metric</th><th scope="col">{from.name}</th><th scope="col">{to.name}</th>
                <th scope="col">Signed change</th><th scope="col">Size of change</th><th scope="col">Relative change</th>
              </tr>
            </thead>
            <tbody>
              {deltas.map((d) => {
                const [label, unit] = METRICS[d.metric];
                return (
                  <tr key={d.metric}>
                    <th scope="row">{label}</th>
                    <td>{formatNumber(d.reference, unit)}</td>
                    <td>{formatNumber(d.predicted, unit)}</td>
                    <td>{formatSigned(d.absolute, changeUnit(unit))}</td>
                    <td>{formatNumber(d.absolute === null ? null : Math.abs(d.absolute), changeUnit(unit))}</td>
                    <td>{formatSigned(d.relativePercent, '%', 1)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollArea>
      </details>
    </div>
  );
}
