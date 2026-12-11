import { useMutation, useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import { transactionsApi } from '../../lib/api/endpoints';
import type { TransactionView } from '../../lib/api/types';
import { formatDateTime, relativeTime } from '../../lib/dates';
import { formatMoney } from '../../lib/money';
import { qk } from '../../lib/query-client';
import { patchTransactionCaches } from '../../realtime/manager';
import { usePrefs } from '../../stores/prefs';
import { toast } from '../../stores/toast';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { PageSpinner } from '../ui/Spinner';
import { ErrorState, InlineError } from '../ui/States';
import { FlagBadges, VerificationBadge } from './Badges';

interface Props {
  shopId: string;
  transactionId: string | null;
  initial?: TransactionView | null;
  canManage: boolean;
  onClose: () => void;
}

function Row({ label, children, hidden }: { label: string; children: ReactNode; hidden?: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-3 py-2 text-sm">
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="col-span-2 break-words text-slate-900 dark:text-slate-100">
        {hidden ? <span className="text-slate-400 italic">Hidden by your sharing rule</span> : children}
      </dd>
    </div>
  );
}

const deliveryTone = {
  PENDING: 'info',
  SENT: 'brand',
  DELIVERED: 'good',
  SEEN: 'good',
  FAILED: 'critical',
  SKIPPED: 'neutral',
  CANCELLED: 'neutral',
} as const;

export function TransactionDrawer({ shopId, transactionId, initial, canManage, onClose }: Props) {
  const t = useT();
  const calendar = usePrefs((s) => s.calendar);
  const locale = usePrefs((s) => s.locale);
  const open = transactionId !== null;

  const query = useQuery({
    queryKey: qk.transaction(shopId, transactionId ?? 'none'),
    queryFn: () => transactionsApi.get(shopId, transactionId as string),
    enabled: open,
    initialData: initial && initial.id === transactionId ? initial : undefined,
    // Always fetch once so owners get the deliveries table.
    initialDataUpdatedAt: 0,
  });

  const reverify = useMutation({
    mutationFn: () => transactionsApi.reverify(shopId, transactionId as string),
    onSuccess: (tx) => {
      patchTransactionCaches(tx);
      toast.info(`Verification: ${t(`vs.${tx.verification.status}`)}`);
    },
  });

  const tx = query.data;
  const isHidden = (field: string) => tx?.hidden.includes(field) ?? false;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      variant="drawer"
      title={t('tx.details')}
      footer={
        tx && (
          <>
            {tx.verification.sourceUrl && (
              <a
                href={tx.verification.sourceUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium text-teal-700 hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-500/10"
              >
                Official receipt ↗
              </a>
            )}
            <Button variant="secondary" onClick={() => reverify.mutate()} loading={reverify.isPending}>
              {t('tx.reverify')}
            </Button>
            <Button onClick={onClose}>{t('common.close')}</Button>
          </>
        )
      }
    >
      {query.isLoading && !tx ? (
        <PageSpinner />
      ) : query.error && !tx ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : tx ? (
        <div className="space-y-5">
          {tx.flags.includes('SPOOF_SUSPECT') && (
            <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200">
              <strong>⚠ {t('flag.SPOOF_SUSPECT')}.</strong> This SMS looked like a bank message but came from an ordinary phone
              number. Do not release goods unless the bank verification below says <em>Verified</em>.
            </div>
          )}

          <div className="text-center">
            <p className="text-xs tracking-wide text-slate-500 uppercase">{t(`dir.${tx.direction}`)}</p>
            <p className="mt-1 text-4xl font-semibold text-slate-900 dark:text-slate-50">
              {formatMoney(tx.amount, { direction: tx.direction })} <span className="text-xl text-slate-500">{tx.currency}</span>
            </p>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{tx.providerName}</p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              <VerificationBadge status={tx.verification.status} large />
              <FlagBadges flags={tx.flags} />
            </div>
          </div>

          <dl className="divide-y divide-slate-200 dark:divide-slate-800">
            <Row label={t('tx.counterparty')} hidden={isHidden('counterparty')}>
              {tx.counterparty ?? '—'}
              {tx.counterpartyAccount && <span className="ml-2 text-slate-500">({tx.counterpartyAccount})</span>}
            </Row>
            <Row label={t('common.reference')} hidden={isHidden('reference')}>
              <span className="font-mono">{tx.reference ?? '—'}</span>
            </Row>
            <Row label={t('tx.reason')} hidden={isHidden('reason')}>
              {tx.reason ?? '—'}
            </Row>
            <Row label={t('tx.balance')} hidden={isHidden('balance')}>
              {formatMoney(tx.balance, { currency: tx.balance ? tx.currency : null })}
            </Row>
            <Row label={t('tx.fee')} hidden={isHidden('fee')}>
              {formatMoney(tx.fee, { currency: tx.fee ? tx.currency : null })}
            </Row>
            <Row label="Occurred">{formatDateTime(tx.occurredAt, calendar, locale)}</Row>
            <Row label="Received">{formatDateTime(tx.receivedAt, calendar, locale)}</Row>
            <Row label="Type">
              {tx.type} · parsed by {tx.parseSource.toLowerCase()}
              {tx.ruleVersion ? ` (rules v${tx.ruleVersion})` : ''}
            </Row>
            {tx.capturedBy && <Row label={t('tx.capturedBy')}>{tx.capturedBy.deviceName ?? tx.capturedBy.deviceId}</Row>}
            <Row label="Shop">{tx.shopName}</Row>
          </dl>

          <section>
            <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">{t('tx.checks')}</h3>
            <div className="rounded-lg ring-1 ring-slate-200 dark:ring-slate-800">
              <dl className="divide-y divide-slate-200 px-3 dark:divide-slate-800">
                <Row label="Status">
                  <VerificationBadge status={tx.verification.status} />
                  {tx.verification.checkedAt && (
                    <span className="ml-2 text-xs text-slate-500">checked {relativeTime(tx.verification.checkedAt)}</span>
                  )}
                </Row>
                {tx.verification.verifiedAmount && (
                  <Row label="Bank amount">{formatMoney(tx.verification.verifiedAmount, { currency: tx.currency })}</Row>
                )}
                {tx.verification.payerName && <Row label="Payer (bank)">{tx.verification.payerName}</Row>}
                {tx.verification.receiverName && <Row label="Receiver (bank)">{tx.verification.receiverName}</Row>}
              </dl>
              {tx.verification.checks.length > 0 && (
                <ul className="border-t border-slate-200 px-3 py-2 dark:border-slate-800">
                  {tx.verification.checks.map((c) => (
                    <li key={c.name} className="flex items-start gap-2 py-1 text-sm">
                      <span aria-hidden="true" className={c.ok ? 'text-green-600' : 'text-red-600'}>
                        {c.ok ? '✓' : '✕'}
                      </span>
                      <span>
                        <span className="font-medium">{c.name.replaceAll('_', ' ').toLowerCase()}</span>
                        <span className="sr-only">{c.ok ? ' passed' : ' failed'}</span>
                        {c.detail && <span className="block text-xs text-slate-500">{c.detail}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <InlineError error={reverify.error} />
          </section>

          {canManage && tx.deliveries && (
            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100">{t('tx.deliveries')}</h3>
              {tx.deliveries.length === 0 ? (
                <p className="text-sm text-slate-500">No deliveries for this transaction.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg ring-1 ring-slate-200 dark:ring-slate-800">
                  <table className="min-w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs text-slate-500 dark:bg-slate-800/50">
                      <tr>
                        <th className="px-3 py-2 font-medium">Channel</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">Attempts</th>
                        <th className="px-3 py-2 font-medium">Updated</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {tx.deliveries.map((d) => (
                        <tr key={d.id}>
                          <td className="px-3 py-2">
                            {d.channel}
                            {d.provider && <span className="ml-1 text-xs text-slate-500">via {d.provider}</span>}
                          </td>
                          <td className="px-3 py-2">
                            <Badge tone={deliveryTone[d.status]}>{d.status}</Badge>
                            {d.error && <span className="block text-xs text-red-600">{d.error}</span>}
                          </td>
                          <td className="px-3 py-2 tabular-nums">{d.attempts}</td>
                          <td className="px-3 py-2 text-xs text-slate-500">{relativeTime(d.updatedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      ) : null}
    </Dialog>
  );
}
