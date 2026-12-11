import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { StatTile } from '../components/charts/StatTile';
import { TransactionDrawer } from '../components/tx/TransactionDrawer';
import { TransactionRow } from '../components/tx/TransactionRow';
import { Button } from '../components/ui/Button';
import { buttonClasses } from '../components/ui/button-classes';
import { Card, CardHeader, PageHeader } from '../components/ui/Card';
import { PageSpinner } from '../components/ui/Spinner';
import { EmptyState, ErrorState } from '../components/ui/States';
import { useT } from '../i18n';
import { canManage, useCurrentShop } from '../hooks/useShops';
import { useTransactionList } from '../hooks/useTransactions';
import { shopsApi } from '../lib/api/endpoints';
import type { TransactionView } from '../lib/api/types';
import { formatDate, startOfAddisDay } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { notificationPermission, requestNotificationPermission } from '../lib/notify';
import { qk } from '../lib/query-client';
import { usePrefs } from '../stores/prefs';
import { useRealtime } from '../stores/realtime';

function NotificationPrompt() {
  const [perm, setPerm] = useState(notificationPermission());
  if (perm !== 'default') return null;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl bg-teal-50 p-4 text-sm text-teal-900 ring-1 ring-teal-600/20 dark:bg-teal-500/10 dark:text-teal-100">
      <span aria-hidden="true" className="text-xl">
        🔔
      </span>
      <p className="flex-1">Turn on browser notifications to hear about payments even when this tab is in the background.</p>
      <Button size="sm" onClick={() => void requestNotificationPermission().then(setPerm)}>
        Enable notifications
      </Button>
    </div>
  );
}

export function DashboardPage() {
  const t = useT();
  const { shop } = useCurrentShop();
  const calendar = usePrefs((s) => s.calendar);
  const locale = usePrefs((s) => s.locale);
  const [openTx, setOpenTx] = useState<TransactionView | null>(null);
  // Fixed for the lifetime of the page so the query key stays stable.
  const [todayFrom] = useState(() => startOfAddisDay());
  const shopId = shop?.id;

  const stats = useQuery({
    queryKey: qk.stats(shopId ?? 'none', todayFrom),
    queryFn: () => shopsApi.stats(shopId as string, todayFrom),
    enabled: Boolean(shopId),
    placeholderData: (prev) => prev,
  });
  const filters = useMemo(() => ({ from: todayFrom }), [todayFrom]);
  const list = useTransactionList(shopId, filters, 30);
  const liveFeed = useRealtime((s) => s.feed);

  const items = useMemo(() => {
    const map = new Map<string, TransactionView>();
    for (const page of list.data?.pages ?? []) for (const tx of page.items) map.set(tx.id, tx);
    for (const tx of liveFeed) {
      if (tx.shopId === shopId && tx.receivedAt >= todayFrom) map.set(tx.id, { ...map.get(tx.id), ...tx });
    }
    return [...map.values()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  }, [list.data, liveFeed, shopId, todayFrom]);

  if (!shop) return <PageSpinner />;

  const totals = stats.data?.totals;
  const verification = stats.data?.verification ?? {};
  const totalChecked = Object.values(verification).reduce((a, b) => a + (b ?? 0), 0);
  const verifiedPct = totalChecked > 0 ? Math.round(((verification.VERIFIED ?? 0) / totalChecked) * 100) : null;
  const spoofToday = items.filter((tx) => tx.flags.includes('SPOOF_SUSPECT'));

  return (
    <>
      <PageHeader
        title={`${t('dash.title')} · ${shop.name}`}
        subtitle={formatDate(new Date(), calendar, locale)}
        actions={
          <>
            <Link to="/verify" className={buttonClasses('secondary')}>
              {t('nav.verify')}
            </Link>
            <Link to="/cashier" className={buttonClasses('primary')}>
              {t('nav.cashier')}
            </Link>
          </>
        }
      />
      <NotificationPrompt />

      {spoofToday.length > 0 && (
        <div role="alert" className="mb-5 rounded-xl border-2 border-red-500 bg-red-50 p-4 text-red-900 dark:bg-red-500/10 dark:text-red-100">
          <p className="font-semibold">⚠ {t('dash.spoofWarning')}</p>
          <ul className="mt-2 space-y-1 text-sm">
            {spoofToday.slice(0, 3).map((tx) => (
              <li key={tx.id}>
                <button type="button" className="underline" onClick={() => setOpenTx(tx)}>
                  {formatMoney(tx.amount, { currency: tx.currency })} · {tx.summary}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label={t('dash.moneyIn')}
          value={totals ? formatMoney(totals.credit, { currency: shop.settings.currency }) : '—'}
          loading={stats.isFetching}
        />
        <StatTile
          label={t('dash.moneyOut')}
          value={totals ? formatMoney(totals.debit, { currency: shop.settings.currency }) : '—'}
          loading={stats.isFetching}
        />
        <StatTile label={t('dash.count')} value={totals ? totals.count.toLocaleString('en-US') : '—'} loading={stats.isFetching} />
        <StatTile
          label={t('dash.verifiedShare')}
          value={verifiedPct === null ? '—' : `${verifiedPct}%`}
          note={totalChecked ? `${verification.VERIFIED ?? 0} of ${totalChecked} checked with the bank` : undefined}
          loading={stats.isFetching}
        />
      </div>

      <Card>
        <CardHeader
          title={t('dash.liveFeed')}
          subtitle={canManage(shop.myRole) ? 'All transactions of this shop' : 'Transactions shared with you'}
          actions={
            <Link to="/transactions" className="text-sm font-medium text-teal-700 hover:underline dark:text-teal-400">
              {t('nav.transactions')} →
            </Link>
          }
        />
        {list.isLoading ? (
          <PageSpinner />
        ) : list.error && items.length === 0 ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon="💸" title={t('dash.noTransactions')} />
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {items.map((tx) => (
              <TransactionRow key={tx.id} tx={tx} onOpen={setOpenTx} />
            ))}
          </ul>
        )}
        {list.hasNextPage && (
          <div className="border-t border-slate-200 p-3 text-center dark:border-slate-800">
            <Button variant="ghost" size="sm" onClick={() => void list.fetchNextPage()} loading={list.isFetchingNextPage}>
              {t('common.loadMore')}
            </Button>
          </div>
        )}
      </Card>

      <TransactionDrawer
        shopId={shop.id}
        transactionId={openTx?.id ?? null}
        initial={openTx}
        canManage={canManage(shop.myRole)}
        onClose={() => setOpenTx(null)}
      />
    </>
  );
}
