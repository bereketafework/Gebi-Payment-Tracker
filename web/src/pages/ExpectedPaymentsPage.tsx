import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { buttonClasses } from '../components/ui/button-classes';
import { Card, CardBody, CardHeader, PageHeader } from '../components/ui/Card';
import { Input, Select } from '../components/ui/Field';
import { PageSpinner } from '../components/ui/Spinner';
import { EmptyState, ErrorState, InlineError } from '../components/ui/States';
import { useT } from '../i18n';
import { useCurrentShop } from '../hooks/useShops';
import { useExpectedPayments } from '../hooks/useExpected';
import { expectedApi } from '../lib/api/endpoints';
import type { ExpectedPayment, ExpectedStatus } from '../lib/api/types';
import { relativeTime, timeUntil } from '../lib/dates';
import { formatMoney, parseMoneyInput } from '../lib/money';
import { KNOWN_PROVIDERS, providerShortName } from '../lib/providers';
import { qk, queryClient } from '../lib/query-client';

const statusTone = { OPEN: 'info', MATCHED: 'good', EXPIRED: 'neutral', CANCELLED: 'neutral' } as const;

export function ExpectedPaymentsPage() {
  const t = useT();
  const { shop } = useCurrentShop();
  const [tab, setTab] = useState<ExpectedStatus>('OPEN');
  const [form, setForm] = useState({ amount: '', tolerance: '', provider: '', note: '', expiresInMinutes: '30' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const list = useExpectedPayments(shop?.id, tab, tab === 'OPEN' ? 15_000 : undefined);

  const create = useMutation({
    mutationFn: () =>
      expectedApi.create(shop?.id as string, {
        amount: parseMoneyInput(form.amount) as string,
        tolerance: form.tolerance ? (parseMoneyInput(form.tolerance) ?? undefined) : undefined,
        provider: form.provider || undefined,
        note: form.note.trim() || undefined,
        expiresInMinutes: Number(form.expiresInMinutes) || 30,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.expected(shop?.id as string) });
      setForm({ ...form, amount: '', note: '' });
    },
  });
  const cancel = useMutation({
    mutationFn: (id: string) => expectedApi.cancel(shop?.id as string, id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.expected(shop?.id as string) }),
  });

  if (!shop) return <PageSpinner />;

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!parseMoneyInput(form.amount)) errs.amount = 'Enter a valid amount';
    if (form.tolerance && !parseMoneyInput(form.tolerance)) errs.tolerance = 'Enter a valid amount';
    const mins = Number(form.expiresInMinutes);
    if (!Number.isInteger(mins) || mins < 1 || mins > 1440) errs.expiresInMinutes = '1–1440 minutes';
    setErrors(errs);
    if (!Object.keys(errs).length) create.mutate();
  }

  const items: ExpectedPayment[] = list.data ?? [];

  return (
    <>
      <PageHeader
        title={t('expected.title')}
        subtitle="Tell Gebi which amount you are waiting for; it turns green the moment a matching payment arrives."
        actions={
          <Link to="/cashier" className={buttonClasses('primary')}>
            {t('nav.cashier')}
          </Link>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader title={t('expected.create')} />
          <CardBody>
            <form className="space-y-4" onSubmit={submit} noValidate>
              <Input label={t('common.amount')} inputMode="decimal" value={form.amount} error={errors.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} autoFocus />
              <Input
                label="Tolerance"
                inputMode="decimal"
                placeholder="0.00"
                value={form.tolerance}
                error={errors.tolerance}
                hint="Accept payments this much above or below the amount."
                onChange={(e) => setForm({ ...form, tolerance: e.target.value })}
              />
              <Select label={t('common.provider')} value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
                <option value="">Any bank / wallet</option>
                {KNOWN_PROVIDERS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <Input label="Note" placeholder="e.g. Table 4, customer name" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
              <Input
                label="Expires after (minutes)"
                inputMode="numeric"
                value={form.expiresInMinutes}
                error={errors.expiresInMinutes}
                onChange={(e) => setForm({ ...form, expiresInMinutes: e.target.value })}
              />
              <InlineError error={create.error} />
              <Button type="submit" className="w-full" loading={create.isPending}>
                {t('cashier.start')}
              </Button>
            </form>
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <div className="flex gap-1 border-b border-slate-200 px-4 pt-3 dark:border-slate-800" role="tablist">
            {(['OPEN', 'MATCHED', 'EXPIRED', 'CANCELLED'] as ExpectedStatus[]).map((s) => (
              <button
                key={s}
                role="tab"
                type="button"
                aria-selected={tab === s}
                onClick={() => setTab(s)}
                className={
                  'border-b-2 px-3 pb-2 text-sm font-medium ' +
                  (tab === s ? 'border-teal-600 text-teal-800 dark:text-teal-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200')
                }
              >
                {s.charAt(0) + s.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
          {list.isLoading ? (
            <PageSpinner />
          ) : list.error ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState icon="⏱" title={tab === 'OPEN' ? t('expected.empty') : 'Nothing here yet.'} />
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold tabular-nums">
                      {formatMoney(p.amount, { currency: shop.settings.currency })}
                      {p.tolerance && p.tolerance !== '0.00' && <span className="ml-2 text-xs font-normal text-slate-500">± {formatMoney(p.tolerance)}</span>}
                    </p>
                    <p className="text-xs text-slate-500">
                      {p.provider ? providerShortName(p.provider) : 'Any bank'}
                      {p.note ? ` · ${p.note}` : ''} · created {relativeTime(p.createdAt)}
                      {p.status === 'OPEN' && ` · expires ${timeUntil(p.expiresAt)}`}
                    </p>
                  </div>
                  <Badge tone={statusTone[p.status]}>{p.status}</Badge>
                  {p.status === 'MATCHED' && p.matchedTransactionId && (
                    <Link to={`/transactions?tx=${encodeURIComponent(p.matchedTransactionId)}`} className="text-sm font-medium text-teal-700 hover:underline dark:text-teal-400">
                      View payment
                    </Link>
                  )}
                  {p.status === 'OPEN' && (
                    <Button variant="ghost" size="sm" onClick={() => cancel.mutate(p.id)} loading={cancel.isPending && cancel.variables === p.id}>
                      {t('common.cancel')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
