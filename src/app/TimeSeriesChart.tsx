import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ScrollArea } from './controls.tsx';
import { formatDuration, formatNumber } from './format.ts';

export interface ChartSeries {
  readonly name: string;
  readonly className: string;
  readonly values: readonly number[];
}
interface Props {
  readonly title: string;
  readonly unit: string;
  readonly series: readonly ChartSeries[];
  readonly binWidthUs: number;
  readonly endUs: number;
  readonly warmupUs: number;
}

const HEIGHT = 168;
const MARGIN = { top: 14, right: 12, bottom: 24, left: 52 };

/** Smallest of 1, 2, 2.5 or 5 times a power of ten that covers `value` in four steps. */
function tickStep(value: number): number {
  const rough = value / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 2.5, 5, 10].find((m) => m * power >= rough) ?? 10) * power;
}

/** Step chart of values the engine recorded per time bin. Nothing is smoothed or interpolated. */
export function TimeSeriesChart({ title, unit, series, binWidthUs, endUs, warmupUs }: Props) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  const [tableOpen, setTableOpen] = useState(false);
  const bins = series[0]?.values.length ?? 0;

  // Measured before the first paint, so a narrow page never shows a chart that is too wide.
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    setWidth(Math.max(240, element.getBoundingClientRect().width));
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setWidth(Math.max(240, entry.contentRect.width));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const highest = Math.max(0, ...series.map((s) => s.values.reduce((max, v) => Math.max(max, v), 0)));
  const step = highest > 0 ? tickStep(highest) : 1;
  const top = Math.max(step, Math.ceil(highest / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const plotWidth = width - MARGIN.left - MARGIN.right;
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const x = (us: number): number => MARGIN.left + (us / endUs) * plotWidth;
  const y = (value: number): number => MARGIN.top + plotHeight - (value / top) * plotHeight;
  const binEnd = (i: number): number => Math.min(endUs, (i + 1) * binWidthUs);
  const range = (i: number): string => `${formatDuration(i * binWidthUs)} to ${formatDuration(binEnd(i))}`;
  const line = (values: readonly number[]): string =>
    values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i * binWidthUs)},${y(v)}H${x(binEnd(i))}`).join('');
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * endUs);
  const move = (index: number): void => {
    setActive(Math.min(bins - 1, Math.max(0, index)));
  };

  return (
    <figure className="chart" ref={box}>
      <figcaption id={id}>
        <strong>{title}</strong> <span className="muted">{unit}</span>
      </figcaption>
      {series.length > 1 && (
        <ul className="legend">
          {series.map((s) => (
            <li key={s.name}><i className={`line-key ${s.className}`} />{s.name}</li>
          ))}
        </ul>
      )}
      <div className="plot">
        <svg
          width={width}
          height={HEIGHT}
          role="slider"
          tabIndex={0}
          aria-labelledby={id}
          aria-valuemin={0}
          aria-valuemax={Math.max(0, bins - 1)}
          aria-valuenow={active ?? 0}
          aria-valuetext={active === null ? 'Use the arrow keys to read values' : `${range(active)}: ${series.map((s) => `${s.name} ${formatNumber(s.values[active] ?? null)}`).join(', ')}`}
          onPointerMove={(e) => {
            const at = ((e.clientX - e.currentTarget.getBoundingClientRect().left - MARGIN.left) / plotWidth) * endUs;
            move(Math.floor(at / binWidthUs));
          }}
          onPointerLeave={() => { setActive(null); }}
          onBlur={() => { setActive(null); }}
          onKeyDown={(e) => {
            const delta = { ArrowRight: 1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key];
            if (delta !== undefined) move((active ?? -1) + delta);
            else if (e.key === 'Home') move(0);
            else if (e.key === 'End') move(bins - 1);
            else return;
            e.preventDefault();
          }}
        >
          {warmupUs > 0 && (
            <>
              <rect className="warmup" x={x(0)} y={MARGIN.top} width={x(warmupUs) - x(0)} height={plotHeight} />
              {x(warmupUs) - x(0) > 56 && <text className="tick" x={x(0) + 4} y={MARGIN.top + 11}>Warm-up</text>}
            </>
          )}
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(t)} y2={y(t)} />
              <text className="tick" x={MARGIN.left - 6} y={y(t) + 4} textAnchor="end">{formatNumber(t)}</text>
            </g>
          ))}
          {xTicks.map((t, i) => (
            <text key={t} className="tick" x={x(t)} y={HEIGHT - 6} textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}>
              {formatNumber(t / 1e6, 's', 1)}
            </text>
          ))}
          {series.map((s) => <path key={s.name} className={`series ${s.className}`} d={line(s.values)} />)}
          {active !== null && (
            <line className="crosshair" x1={x((active * binWidthUs + binEnd(active)) / 2)} x2={x((active * binWidthUs + binEnd(active)) / 2)} y1={MARGIN.top} y2={MARGIN.top + plotHeight} />
          )}
        </svg>
        {active !== null && (
          <div className={x(active * binWidthUs) > width / 2 ? 'tooltip left' : 'tooltip right'} aria-hidden>
            <span className="muted">{range(active)}</span>
            {series.map((s) => (
              <span key={s.name}>
                <i className={`line-key ${s.className}`} />
                <strong>{formatNumber(s.values[active] ?? null)}</strong> {s.name}
              </span>
            ))}
          </div>
        )}
      </div>
      <details onToggle={(e) => { setTableOpen(e.currentTarget.open); }}>
        <summary>Show as table</summary>
        {tableOpen && (
          <ScrollArea label={`${title}, values`} className="table-view">
            <table>
              <thead>
                <tr><th scope="col">Virtual time</th>{series.map((s) => <th key={s.name} scope="col">{s.name}</th>)}</tr>
              </thead>
              <tbody>
                {Array.from({ length: bins }, (_, i) => (
                  <tr key={i}>
                    <th scope="row">{range(i)}</th>
                    {series.map((s) => <td key={s.name}>{formatNumber(s.values[i] ?? null)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
        )}
      </details>
    </figure>
  );
}
