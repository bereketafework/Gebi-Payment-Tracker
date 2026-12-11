import { useElementWidth } from './chart-utils';

export interface Segment {
  key: string;
  label: string;
  value: number;
  /** CSS custom property for the fill, e.g. "--status-good". */
  colorVar: string;
  /** Status icon so meaning never relies on color alone. */
  icon: string;
  /** Label ink inside the fill: white or near-black depending on fill luminance. */
  ink: 'light' | 'dark';
}

/**
 * Tall segmented bar (28px): one whole split into parts, 2px surface gaps, 4px corners, share printed
 * inside a block only when it fits; the legend names every part with its count (the table view).
 */
export function SegmentedBar({ title, segments }: { title: string; segments: Segment[] }) {
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const total = segments.reduce((a, s) => a + s.value, 0);
  const visible = segments.filter((s) => s.value > 0);
  const gaps = Math.max(0, visible.length - 1) * 2;
  const usable = Math.max(0, width - gaps);
  // Left edge of each segment (2px surface gap between fills), computed before rendering.
  const offsets = visible.reduce<number[]>((acc, _s, i) => {
    acc.push(i === 0 ? 0 : acc[i - 1] + (visible[i - 1].value / total) * usable + 2);
    return acc;
  }, []);

  return (
    <figure className="viz-root">
      <figcaption className="mb-3 text-sm font-semibold text-[var(--text-primary)]">{title}</figcaption>
      <div ref={ref}>
        {total === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">No transactions in this period.</p>
        ) : (
          <svg width={width} height={28} role="img" aria-label={`${title}: ${visible.map((s) => `${s.label} ${s.value}`).join(', ')}`} className="block">
            {visible.map((s, i) => {
              const x = offsets[i];
              const w = (s.value / total) * usable;
              const pct = Math.round((s.value / total) * 100);
              const label = `${pct}%`;
              const fits = w >= label.length * 7 + 12;
              return (
                <g key={s.key}>
                  <rect x={x} y={0} width={w} height={28} rx={4} fill={`var(${s.colorVar})`}>
                    <title>{`${s.label}: ${s.value} (${pct}%)`}</title>
                  </rect>
                  {fits && (
                    <text x={x + 6} y={14} dy="0.32em" className="text-[12px] font-semibold" fill={s.ink === 'light' ? '#ffffff' : '#0b0b0b'}>
                      {label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
        {segments.map((s) => (
          <li key={s.key} className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
            <span className="inline-block size-2.5 rounded-[2px]" style={{ background: `var(${s.colorVar})` }} aria-hidden="true" />
            <span aria-hidden="true">{s.icon}</span>
            <span>{s.label}</span>
            <span className="font-semibold text-[var(--text-primary)] tabular-nums">{s.value.toLocaleString('en-US')}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
