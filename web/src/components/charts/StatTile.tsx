import type { ReactNode } from 'react';
import { cn } from '../ui/cn';

/** Stat tile per the dataviz contract: label · value (proportional figures) · optional note. */
export function StatTile({ label, value, note, loading, className }: { label: string; value: ReactNode; note?: ReactNode; loading?: boolean; className?: string }) {
  return (
    <div className={cn('rounded-xl bg-white p-4 shadow-xs ring-1 ring-slate-900/10 dark:bg-slate-900 dark:ring-white/10', className)}>
      <p className="text-sm text-slate-600 dark:text-slate-400">{label}</p>
      <p className={cn('mt-1 text-2xl font-semibold text-slate-900 transition-opacity dark:text-slate-50', loading && 'opacity-50')}>
        {value}
      </p>
      {note && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{note}</p>}
    </div>
  );
}
