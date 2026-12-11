import { Badge, type BadgeTone } from '../ui/Badge';
import { useT } from '../../i18n';
import type { TxFlag, VerificationStatus } from '../../lib/api/types';

const statusTone: Record<VerificationStatus, { tone: BadgeTone; icon: string }> = {
  VERIFIED: { tone: 'good', icon: '✓' },
  PENDING: { tone: 'info', icon: '…' },
  MISMATCH: { tone: 'critical', icon: '✕' },
  NOT_FOUND: { tone: 'critical', icon: '✕' },
  UNREACHABLE: { tone: 'warning', icon: '!' },
  UNSUPPORTED: { tone: 'neutral', icon: '–' },
  SKIPPED: { tone: 'neutral', icon: '–' },
  ERROR: { tone: 'serious', icon: '!' },
};

export function VerificationBadge({ status, large }: { status: VerificationStatus; large?: boolean }) {
  const t = useT();
  const s = statusTone[status] ?? statusTone.SKIPPED;
  return (
    <Badge tone={s.tone} icon={s.icon} className={large ? 'px-3 py-1 text-sm' : undefined}>
      {t(`vs.${status}`)}
    </Badge>
  );
}

const flagTone: Record<TxFlag, BadgeTone> = {
  SPOOF_SUSPECT: 'critical',
  DUPLICATE_REFERENCE: 'critical',
  AMOUNT_MISMATCH: 'serious',
  ACCOUNT_MISMATCH: 'serious',
  LATE_CAPTURE: 'warning',
  UNKNOWN_FORMAT: 'neutral',
};

export function FlagBadges({ flags }: { flags: TxFlag[] }) {
  const t = useT();
  if (!flags.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {flags.map((f) => (
        <Badge key={f} tone={flagTone[f] ?? 'neutral'} icon={f === 'SPOOF_SUSPECT' ? '⚠' : '!'}>
          {t(`flag.${f}`)}
        </Badge>
      ))}
    </span>
  );
}

export function DirectionIcon({ direction }: { direction: 'CREDIT' | 'DEBIT' }) {
  const credit = direction === 'CREDIT';
  return (
    <span
      aria-hidden="true"
      className={
        'inline-flex size-9 shrink-0 items-center justify-center rounded-full text-lg font-semibold ' +
        (credit
          ? 'bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300'
          : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300')
      }
    >
      {credit ? '↓' : '↑'}
    </span>
  );
}
