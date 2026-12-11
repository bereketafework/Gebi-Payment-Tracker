import { memo } from 'react';
import { useSeenOnVisible } from '../../hooks/useSeenOnVisible';
import { formatDateTime, formatTime } from '../../lib/dates';
import { formatMoney } from '../../lib/money';
import type { TransactionView } from '../../lib/api/types';
import { usePrefs } from '../../stores/prefs';
import { cn } from '../ui/cn';
import { DirectionIcon, FlagBadges, VerificationBadge } from './Badges';

interface Props {
  tx: TransactionView;
  onOpen?: (tx: TransactionView) => void;
  showShop?: boolean;
  showDate?: boolean;
  highlight?: boolean;
}

export const TransactionRow = memo(function TransactionRow({ tx, onOpen, showShop, showDate, highlight }: Props) {
  const ref = useSeenOnVisible<HTMLLIElement>(tx.id);
  const calendar = usePrefs((s) => s.calendar);
  const locale = usePrefs((s) => s.locale);
  const spoof = tx.flags.includes('SPOOF_SUSPECT');
  const credit = tx.direction === 'CREDIT';

  return (
    <li
      ref={ref}
      className={cn(
        'group relative',
        spoof && 'bg-red-50/70 dark:bg-red-500/10',
        highlight && 'animate-[gebi-flash_2s_ease-out]',
      )}
    >
      <button
        type="button"
        onClick={() => onOpen?.(tx)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none sm:px-5 dark:hover:bg-slate-800/60 dark:focus-visible:bg-slate-800/60"
      >
        {spoof && <span className="absolute inset-y-0 left-0 w-1 bg-red-600" aria-hidden="true" />}
        <DirectionIcon direction={tx.direction} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate text-sm font-medium text-slate-900 dark:text-slate-50">
              {tx.counterparty ?? (credit ? 'Incoming payment' : 'Outgoing payment')}
            </span>
            <VerificationBadge status={tx.verification.status} />
            <FlagBadges flags={tx.flags} />
          </div>
          <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
            {tx.providerName}
            {tx.reference ? ` · ${tx.reference}` : ''}
            {showShop ? ` · ${tx.shopName}` : ''}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p
            className={cn(
              'text-base font-semibold tabular-nums',
              spoof
                ? 'text-red-700 line-through decoration-red-400/70 dark:text-red-400'
                : credit
                  ? 'text-green-700 dark:text-green-400'
                  : 'text-slate-800 dark:text-slate-200',
            )}
          >
            {formatMoney(tx.amount, { direction: tx.direction })}
            <span className="ml-1 text-xs font-normal text-slate-500">{tx.currency}</span>
          </p>
          <p className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {showDate ? formatDateTime(tx.occurredAt, calendar, locale) : formatTime(tx.occurredAt)}
          </p>
        </div>
      </button>
    </li>
  );
});
