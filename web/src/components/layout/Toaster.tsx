import { useToasts, type ToastTone } from '../../stores/toast';
import { cn } from '../ui/cn';

const tones: Record<ToastTone, string> = {
  info: 'border-sky-300 dark:border-sky-500/40',
  success: 'border-green-400 dark:border-green-500/50',
  warning: 'border-amber-400 dark:border-amber-500/50',
  danger: 'border-red-500 bg-red-50 dark:border-red-500/60 dark:bg-red-950',
};

const icons: Record<ToastTone, string> = { info: 'ℹ', success: '✓', warning: '!', danger: '⚠' };

export function Toaster() {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 sm:items-end">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === 'danger' ? 'alert' : 'status'}
          className={cn(
            'pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border-l-4 bg-white p-3 shadow-lg ring-1 ring-slate-900/10 dark:bg-slate-900 dark:ring-white/10',
            tones[t.tone],
          )}
        >
          <span aria-hidden="true" className="mt-0.5 text-sm font-bold">
            {icons[t.tone]}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-50">{t.title}</p>
            {t.body && <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">{t.body}</p>}
          </div>
          <button
            type="button"
            onClick={() => dismiss(t.id)}
            className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
