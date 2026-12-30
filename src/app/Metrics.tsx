import type { ReactNode } from 'react';
import { Calculator, CircleAlert, CircleCheck, FlaskConical, Gauge } from 'lucide-react';
import { formatNumber } from './format.ts';

export type ResultKind = 'predicted' | 'measured' | 'synthetic';
const KINDS = {
  predicted: ['Predicted', Calculator],
  measured: ['Measured', Gauge],
  synthetic: ['Synthetic, not evidence', FlaskConical],
} as const;

/** Every group of numbers says where it comes from, in words, with an icon and with a colour. */
export function KindTag({ kind }: { readonly kind: ResultKind }) {
  const [label, Icon] = KINDS[kind];
  return <span className={`tag tag-${kind}`}><Icon aria-hidden size={13} /> {label}</span>;
}

export function Verdict({ met }: { readonly met: boolean }) {
  return (
    <strong className={met ? 'verdict-word met' : 'verdict-word unmet'}>
      {met ? <CircleCheck aria-hidden size={17} /> : <CircleAlert aria-hidden size={17} />}
      {met ? 'Requirements met' : 'Requirements not met'}
    </strong>
  );
}

interface MetricProps {
  readonly label: string;
  readonly value: number | null;
  readonly unit: string;
  readonly digits?: number;
  /** What the number is held against, if anything. */
  readonly note?: ReactNode;
}

/** One large number. An undefined metric reads "Unavailable", never zero. */
export function Metric({ label, value, unit, digits = 3, note }: MetricProps) {
  return (
    <div className="metric">
      <span className="metric-label">{label}</span>
      <span className={value === null ? 'metric-value is-missing' : 'metric-value'}>
        {formatNumber(value, unit === '%' ? '%' : '', digits)}
        {value !== null && unit !== '%' && <span className="metric-unit"> {unit}</span>}
      </span>
      {note !== undefined && <span className="metric-note">{note}</span>}
    </div>
  );
}
