import { useState } from 'react';
import { cn } from '../ui/cn';
import { barPath, useElementWidth } from './chart-utils';

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  /** Value printed at the bar tip (one number). */
  tip: string;
  /** Extra tooltip rows (label → value). */
  details?: [string, string][];
}

interface Props {
  title: string;
  data: BarDatum[];
  dimmed?: boolean;
}

const LABEL_W = 92;
const TIP_W = 64;
const ROW_H = 30;
const BAR_H = 18;

/** Single-series horizontal bars (slot 1 color, value at the tip, no legend), hover/focus tooltip and table view. */
export function BarChart({ title, data, dimmed }: Props) {
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const plotW = Math.max(60, width - LABEL_W - TIP_W);
  const max = Math.max(0, ...data.map((d) => d.value));
  const height = data.length * ROW_H;
  const activeDatum = active !== null ? data[active] : null;

  return (
    <figure className="viz-root">
      <figcaption className="mb-3 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[var(--text-primary)]">{title}</span>
        <button
          type="button"
          className="text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
          onClick={() => setShowTable((v) => !v)}
          aria-pressed={showTable}
        >
          {showTable ? 'Show chart' : 'Show table'}
        </button>
      </figcaption>
      {showTable ? (
        <table className="min-w-full text-sm">
          <tbody className="tabular-nums">
            {data.map((d) => (
              <tr key={d.key} className="border-t border-[var(--grid)] first:border-t-0">
                <td className="py-1.5 pr-4">{d.label}</td>
                <td className="py-1.5 text-right font-medium">{d.tip}</td>
                {d.details?.map(([k, v]) => (
                  <td key={k} className="py-1.5 pl-4 text-right text-[var(--text-secondary)]">
                    {k}: {v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div ref={ref} className={cn('relative transition-opacity', dimmed && 'opacity-50')}>
          <svg width={width} height={height} role="img" aria-label={`${title}. Use the table view for exact values.`} className="block">
            <line x1={LABEL_W} x2={LABEL_W} y1={0} y2={height} stroke="var(--axis)" strokeWidth={1} shapeRendering="crispEdges" />
            {data.map((d, i) => {
              const w = max > 0 ? (d.value / max) * plotW : 0;
              const yTop = i * ROW_H + (ROW_H - BAR_H) / 2;
              return (
                <g key={d.key}>
                  {active === i && <rect x={0} y={i * ROW_H} width={width} height={ROW_H} fill="var(--hover-wash)" />}
                  <text x={LABEL_W - 8} y={i * ROW_H + ROW_H / 2} dy="0.32em" textAnchor="end" className="fill-[var(--text-primary)] text-[12px]">
                    {d.label.length > 13 ? `${d.label.slice(0, 12)}…` : d.label}
                  </text>
                  <path d={barPath(LABEL_W, yTop, w, BAR_H)} fill="var(--series-1)" />
                  <text x={LABEL_W + w + 6} y={i * ROW_H + ROW_H / 2} dy="0.32em" className="fill-[var(--text-secondary)] text-[11px] tabular-nums">
                    {d.tip}
                  </text>
                  <rect
                    x={0}
                    y={i * ROW_H}
                    width={width}
                    height={ROW_H}
                    fill="transparent"
                    tabIndex={0}
                    role="button"
                    aria-label={`${d.label}: ${d.tip}${d.details ? `, ${d.details.map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}`}
                    onPointerEnter={() => setActive(i)}
                    onPointerLeave={() => setActive(null)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    className="outline-none"
                  />
                </g>
              );
            })}
          </svg>
          {activeDatum && active !== null && activeDatum.details && (
            <div
              className="pointer-events-none absolute z-10 rounded-lg bg-[var(--tooltip-bg)] px-3 py-2 text-xs shadow-lg ring-1 ring-[var(--border)]"
              style={{ left: LABEL_W + 8, top: active * ROW_H + ROW_H }}
            >
              <p className="mb-1 font-medium text-[var(--text-secondary)]">{activeDatum.label}</p>
              {activeDatum.details.map(([k, v]) => (
                <p key={k} className="flex gap-2">
                  <span className="font-semibold text-[var(--text-primary)] tabular-nums">{v}</span>
                  <span className="text-[var(--text-secondary)]">{k}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
