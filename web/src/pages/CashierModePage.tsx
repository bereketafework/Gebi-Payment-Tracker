import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { VerificationBadge } from '../components/tx/Badges';
import { Button } from '../components/ui/Button';
import { PageSpinner } from '../components/ui/Spinner';
import { InlineError } from '../components/ui/States';
import { cn } from '../components/ui/cn';
import { useT } from '../i18n';
import { useExpectedPayments } from '../hooks/useExpected';
import { useNow } from '../hooks/useNow';
import { useCurrentShop } from '../hooks/useShops';
import { expectedApi, transactionsApi } from '../lib/api/endpoints';
import type { ExpectedPayment, TransactionView } from '../lib/api/types';
import { countdown, formatTime } from '../lib/dates';
import { formatMoney, parseMoneyInput } from '../lib/money';
import { KNOWN_PROVIDERS } from '../lib/providers';
import { qk } from '../lib/query-client';
import { useRealtime } from '../stores/realtime';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];

/** Keeps the screen awake while the cashier screen is open (where supported). */
function useWakeLock() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
    const acquire = () => {
      if (document.visibilityState === 'visible' && nav.wakeLock) {
        nav.wakeLock
          .request('screen')
          .then((l) => {
            lock = l;
          })
          .catch(() => {});
      }
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => {});
    };
  }, []);
}

function ConnectionDot() {
  const status = useRealtime((s) => s.status);
  return (
    <span className="inline-flex items-center gap-2 text-sm text-slate-300">
      <span className={cn('size-2.5 rounded-full', status === 'connected' ? 'bg-green-400' : status === 'connecting' ? 'animate-pulse bg-amber-400' : 'bg-red-500')} />
      {status === 'connected' ? 'Live' : status === 'connecting' ? 'Connecting…' : 'Offline – payments will appear when back online'}
    </span>
  );
}

function PaidScreen({ tx, expected, onNext }: { tx: TransactionView | null; expected: ExpectedPayment; onNext: () => void }) {
  const t = useT();
  const verified = tx?.verification.status === 'VERIFIED';
  const spoof = tx?.flags.includes('SPOOF_SUSPECT');
  return (
    <div
      className={cn(
        'flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center',
        spoof ? 'bg-red-700' : verified ? 'bg-green-600' : 'bg-green-700',
      )}
      role="status"
      aria-live="assertive"
    >
      <div className="animate-[gebi-pop_500ms_cubic-bezier(.2,1.4,.4,1)] text-[8rem] leading-none text-white" aria-hidden="true">
        {spoof ? '⚠' : '✓'}
      </div>
      <p className="text-5xl font-bold tracking-tight text-white sm:text-7xl">
        {spoof ? 'CHECK THIS PAYMENT' : `${t('expected.paid')}${verified ? ' ✓ VERIFIED' : ''}`}
      </p>
      <p className="text-3xl font-semibold text-white/95 sm:text-5xl">{formatMoney(tx?.amount ?? expected.amount, { currency: tx?.currency ?? 'ETB' })}</p>
      {tx && (
        <div className="space-y-2 text-lg text-white/90">
          <p>
            {tx.counterparty ? `From ${tx.counterparty}` : 'Payment received'} · {tx.providerName}
          </p>
          {tx.reference && <p className="font-mono">{tx.reference}</p>}
          <div className="flex justify-center">
            <span className="rounded-lg bg-white px-2 py-1">
              <VerificationBadge status={tx.verification.status} large />
            </span>
          </div>
          {!verified && !spoof && <p className="text-base">Bank verification is still running — it will update here automatically.</p>}
        </div>
      )}
      <Button size="xl" variant="secondary" onClick={onNext} className="mt-4">
        {t('cashier.next')}
      </Button>
    </div>
  );
}

export function CashierModePage() {
  const t = useT();
  const { shop, isLoading } = useCurrentShop();
  const [amount, setAmount] = useState('');
  const [provider, setProvider] = useState('');
  const [current, setCurrent] = useState<ExpectedPayment | null>(null);
  const [error, setError] = useState<string>();
  const now = useNow(1000);
  const lastMatch = useRealtime((s) => s.lastMatch);
  const feed = useRealtime((s) => s.feed);
  useWakeLock();

  // Poll as a safety net in case a realtime event is missed.
  const all = useExpectedPayments(current ? shop?.id : undefined, undefined, current ? 5000 : undefined);
  const serverCopy = current ? all.data?.find((p) => p.id === current.id) : undefined;

  const matchedTxId =
    (current && lastMatch?.expectedPayment.id === current.id ? lastMatch.transaction.id : null) ??
    serverCopy?.matchedTransactionId ??
    null;
  const feedTx = matchedTxId ? (feed.find((tx) => tx.id === matchedTxId) ?? null) : null;
  const fetchedTx = useQuery({
    queryKey: qk.transaction(shop?.id ?? 'none', matchedTxId ?? 'none'),
    queryFn: () => transactionsApi.get(shop?.id as string, matchedTxId as string),
    enabled: Boolean(shop && matchedTxId && !feedTx),
  });
  const matchedTx = feedTx ?? fetchedTx.data ?? (lastMatch?.expectedPayment.id === current?.id ? lastMatch?.transaction : null) ?? null;

  const create = useMutation({
    mutationFn: (amt: string) =>
      expectedApi.create(shop?.id as string, { amount: amt, provider: provider || undefined, expiresInMinutes: 30 }),
    onSuccess: (p) => setCurrent(p),
  });
  const cancel = useMutation({ mutationFn: (id: string) => expectedApi.cancel(shop?.id as string, id) });

  if (isLoading) return <PageSpinner />;
  if (!shop) {
    return (
      <div className="p-8 text-center">
        <Link to="/" className="underline">
          {t('shop.none')}
        </Link>
      </div>
    );
  }

  const status = serverCopy?.status ?? 'OPEN';
  const isPaid = Boolean(current && (matchedTxId || status === 'MATCHED'));
  const isExpired = Boolean(current && !isPaid && (status === 'EXPIRED' || new Date(current.expiresAt).getTime() <= now));

  function press(key: string) {
    setError(undefined);
    if (key === '⌫') setAmount((a) => a.slice(0, -1));
    else if (key === '.' && amount.includes('.')) return;
    else if (/\.\d{2}$/.test(amount)) return;
    else setAmount((a) => (a.length >= 12 ? a : a + key));
  }

  function start() {
    const amt = parseMoneyInput(amount);
    if (!amt || amt === '0.00') {
      setError('Enter the amount to wait for');
      return;
    }
    create.mutate(amt);
  }

  function next() {
    setCurrent(null);
    setAmount('');
    create.reset();
  }

  const recentCredits = feed.filter((tx) => tx.shopId === shop.id && tx.direction === 'CREDIT').slice(0, 4);

  return (
    <div className="flex min-h-dvh flex-col bg-slate-950 text-white">
      <header className="flex items-center justify-between gap-3 px-5 py-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold">{shop.name}</p>
          <ConnectionDot />
        </div>
        <div className="flex gap-2">
          <Button
            variant="ghost"
            className="text-slate-200 hover:bg-white/10"
            onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}
          >
            ⛶ Fullscreen
          </Button>
          <Link to="/" className="inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium text-slate-200 hover:bg-white/10">
            {t('cashier.exit')}
          </Link>
        </div>
      </header>

      {current && isPaid ? (
        <PaidScreen tx={matchedTx} expected={current} onNext={next} />
      ) : current ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center" role="status" aria-live="polite">
          {isExpired ? (
            <>
              <p className="text-3xl font-semibold text-amber-300">No matching payment arrived</p>
              <p className="text-5xl font-bold">{formatMoney(current.amount, { currency: shop.settings.currency })}</p>
              <Button size="xl" onClick={next}>
                {t('cashier.next')}
              </Button>
            </>
          ) : (
            <>
              <p className="text-2xl text-slate-300">{t('expected.waitingFor')}</p>
              <p className="animate-pulse text-6xl font-bold tracking-tight sm:text-8xl">
                {formatMoney(current.amount)} <span className="text-3xl text-slate-400 sm:text-5xl">{shop.settings.currency}</span>
              </p>
              <p className="text-lg text-slate-400">
                {current.provider ? KNOWN_PROVIDERS.find((p) => p.key === current.provider)?.name : 'Any bank or wallet'} · expires in{' '}
                <span className="tabular-nums">{countdown(current.expiresAt, now)}</span>
              </p>
              <Button
                size="lg"
                variant="ghost"
                className="text-slate-300 hover:bg-white/10"
                loading={cancel.isPending}
                onClick={() => {
                  cancel.mutate(current.id);
                  next();
                }}
              >
                {t('common.cancel')}
              </Button>
            </>
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-5 px-4 py-6">
          <p className="text-xl text-slate-300">{t('cashier.enter')}</p>
          <label className="sr-only" htmlFor="cashier-amount">
            {t('common.amount')}
          </label>
          <input
            id="cashier-amount"
            inputMode="decimal"
            autoFocus
            value={amount}
            onChange={(e) => {
              setError(undefined);
              setAmount(e.target.value.replace(/[^\d.]/g, ''));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') start();
            }}
            placeholder="0.00"
            className="w-full max-w-md rounded-2xl border-0 bg-white/5 px-6 py-4 text-center text-6xl font-bold text-white ring-1 ring-white/15 placeholder:text-slate-600 focus:ring-2 focus:ring-teal-400"
          />
          <div className="grid w-full max-w-md grid-cols-3 gap-3">
            {KEYS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => press(k)}
                aria-label={k === '⌫' ? 'Delete' : k}
                className="h-16 rounded-xl bg-white/10 text-2xl font-semibold hover:bg-white/20 active:bg-white/30"
              >
                {k}
              </button>
            ))}
          </div>
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            aria-label={t('common.provider')}
            className="w-full max-w-md rounded-xl border-0 bg-white/10 px-4 py-3 text-base text-white ring-1 ring-white/15"
          >
            <option value="" className="text-slate-900">
              Any bank or wallet
            </option>
            {KNOWN_PROVIDERS.map((p) => (
              <option key={p.key} value={p.key} className="text-slate-900">
                {p.name}
              </option>
            ))}
          </select>
          {error && <p className="text-lg font-medium text-red-400">{error}</p>}
          <div className="w-full max-w-md">
            <InlineError error={create.error} />
          </div>
          <Button size="xl" className="w-full max-w-md" onClick={start} loading={create.isPending}>
            {t('cashier.start')}
          </Button>
        </div>
      )}

      {recentCredits.length > 0 && !isPaid && (
        <footer className="border-t border-white/10 px-5 py-3">
          <p className="mb-2 text-xs tracking-wide text-slate-400 uppercase">Latest payments</p>
          <ul className="flex flex-wrap gap-3">
            {recentCredits.map((tx) => (
              <li key={tx.id} className={cn('rounded-lg px-3 py-2 text-sm', tx.flags.includes('SPOOF_SUSPECT') ? 'bg-red-900/60' : 'bg-white/5')}>
                <span className="font-semibold tabular-nums">{formatMoney(tx.amount)}</span>{' '}
                <span className="text-slate-400">
                  {tx.providerName} · {formatTime(tx.receivedAt)}
                </span>
              </li>
            ))}
          </ul>
        </footer>
      )}
    </div>
  );
}
