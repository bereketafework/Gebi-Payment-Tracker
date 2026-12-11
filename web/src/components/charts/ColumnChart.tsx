import { useState } from 'react';
import { cn } from '../ui/cn';
import { columnPath, niceTicks, tickFormatter, useElementWidth } from './chart-utils';

export interface ColumnSeries {
  id: string;
  name: string;
  /** CSS custom property holding the series color, e.g. "--series-1". */
  colorVar: string;
}

export interface ColumnDatum {
  key: string;
  label: string;
  /** Geometry values (numbers only for drawing). */
  values: Record<string, number>;
  /** Display strings for tooltip/table (already formatted). */
  display: Record<string, string>;
  extra?: string;
}

interface Props {
  title: string;
  series: ColumnSeries[];
  data: ColumnDatum[];
  dimmed?: boolean;
}

const MARGIN = { top: 12, right: 8, bottom: 28, left: 52 };
const PLOT_H = 200;
const BAR_MAX = 24;
const GAP = 2;

/**
 * Grouped columns (≤ 24px marks, 4px rounded data-end, square baseline, 2px surface gap between
 * touching bars), hairline grid, legend for ≥ 2 series, per-group hover/focus tooltip and a table view.
 */
export function ColumnChart({ title, series, data, dimmed }: Props) {
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  const plotW = Math.max(120, width - MARGIN.left - MARGIN.right);
  const max = Math.max(0, ...data.flatMap((d) => series.map((s) => d.values[s.id] ?? 0)));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const fmt = tickFormatter(ticks);
  const y = (v: number) => MARGIN.top + PLOT_H - (v / top) * PLOT_H;
  const band = data.length ? plotW / data.length : plotW;
  const barW = Math.max(2, Math.min(BAR_MAX, (band * 0.72 - GAP * (series.length - 1)) / series.length));
  const groupW = barW * series.length + GAP * (series.length - 1);
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(plotW / 56))));
  const totalH = MARGIN.top + PLOT_H + MARGIN.bottom;
  const activeDatum = active !== null ? data[active] : null;

  return (
    <figure className="viz-root">
      <figcaption className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[var(--text-primary)]">{title}</span>
        <span className="flex flex-wrap items-center gap-4">
          {series.length >= 2 &&
            series.map((s) => (
              <span key={s.id} className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <span className="inline-block size-2.5 rounded-[2px]" style={{ background: `var(${s.colorVar})` }} aria-hidden="true" />
                {s.name}
              </span>
            ))}
          <button
            type="button"
            className="text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
            onClick={() => setShowTable((v) => !v)}
            aria-pressed={showTable}
          >
            {showTable ? 'Show chart' : 'Show table'}
          </button>
        </span>
      </figcaption>

      {showTable ? (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-[var(--text-secondary)]">
                <th className="py-1.5 pr-4 font-medium">Date</th>
                {series.map((s) => (
                  <th key={s.id} className="py-1.5 pr-4 text-right font-medium">
                    {s.name}
                  </th>
                ))}
                {data.some((d) => d.extra) && <th className="py-1.5 text-right font-medium">Count</th>}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.map((d) => (
                <tr key={d.key} className="border-t border-[var(--grid)]">
                  <td className="py-1.5 pr-4">{d.label}</td>
                  {series.map((s) => (
                    <td key={s.id} className="py-1.5 pr-4 text-right">
                      {d.display[s.id]}
                    </td>
                  ))}
                  {d.extra && <td className="py-1.5 text-right">{d.extra}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className={cn('relative transition-opacity', dimmed && 'opacity-50')}>
          <svg width={width} height={totalH} role="img" aria-label={`${title}. Use the table view for exact values.`} className="block overflow-visible">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={MARGIN.left} x2={MARGIN.left + plotW} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'} strokeWidth={1} shapeRendering="crispEdges" />
                <text x={MARGIN.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-[var(--text-secondary)] text-[11px] tabular-nums">
                  {fmt(t)}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const gx = MARGIN.left + i * band + (band - groupW) / 2;
              return (
                <g key={d.key}>
                  {active === i && <rect x={MARGIN.left + i * band} y={MARGIN.top} width={band} height={PLOT_H} fill="var(--hover-wash)" />}
                  {series.map((s, si) => {
                    const v = d.values[s.id] ?? 0;
                    const h = (v / top) * PLOT_H;
                    return <path key={s.id} d={columnPath(gx + si * (barW + GAP), y(v), barW, h)} fill={`var(${s.colorVar})`} />;
                  })}
                  {i % labelEvery === 0 && (
                    <text x={MARGIN.left + i * band + band / 2} y={MARGIN.top + PLOT_H + 18} textAnchor="middle" className="fill-[var(--text-secondary)] text-[11px]">
                      {d.label}
                    </text>
                  )}
                  {/* Hit target: the whole band, bigger than the marks. */}
                  <rect
                    x={MARGIN.left + i * band}
                    y={MARGIN.top}
                    width={band}
                    height={PLOT_H}
                    fill="transparent"
                    tabIndex={0}
                    role="button"
                    aria-label={`${d.label}: ${series.map((s) => `${s.name} ${d.display[s.id]}`).join(', ')}`}
                    onPointerEnter={() => setActive(i)}
                    onPointerLeave={() => setActive(null)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    className="cursor-default outline-none focus-visible:stroke-teal-600"
                  />
                </g>
              );
            })}
          </svg>
          {activeDatum && active !== null && (
            <div
              className="pointer-events-none absolute z-10 min-w-36 -translate-x-1/2 rounded-lg bg-[var(--tooltip-bg)] px-3 py-2 text-xs shadow-lg ring-1 ring-[var(--border)]"
              style={{
                left: Math.min(Math.max(MARGIN.left + active * band + band / 2, 80), width - 80),
                top: 0,
              }}
            >
              <p className="mb-1 font-medium text-[var(--text-secondary)]">{activeDatum.label}</p>
              {series.map((s) => (
                <p key={s.id} className="flex items-center gap-2">
                  <span className="inline-block h-0.5 w-3 rounded" style={{ background: `var(${s.colorVar})` }} aria-hidden="true" />
                  <span className="font-semibold text-[var(--text-primary)] tabular-nums">{activeDatum.display[s.id]}</span>
                  <span className="text-[var(--text-secondary)]">{s.name}</span>
                </p>
              ))}
              {activeDatum.extra && <p className="mt-1 text-[var(--text-secondary)]">{activeDatum.extra} transactions</p>}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
