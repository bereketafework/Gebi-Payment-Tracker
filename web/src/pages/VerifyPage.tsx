import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { VerificationBadge } from '../components/tx/Badges';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardBody, CardHeader, PageHeader } from '../components/ui/Card';
import { Input, Select, Textarea } from '../components/ui/Field';
import { EmptyState, InlineError } from '../components/ui/States';
import { cn } from '../components/ui/cn';
import { useT } from '../i18n';
import { useCurrentShop } from '../hooks/useShops';
import { verificationApi } from '../lib/api/endpoints';
import type { VerificationProvider, VerificationResult, VerifyRequest } from '../lib/api/types';
import { formatDateTime, relativeTime } from '../lib/dates';
import { formatMoney, parseMoneyInput } from '../lib/money';
import { qk, queryClient } from '../lib/query-client';
import { normalizeEthiopianPhone } from '../lib/validation';
import { usePrefs } from '../stores/prefs';

type Mode = 'reference' | 'link' | 'qr';

const providerStatusTone = { WORKING: 'good', BETA: 'info', GEO_RESTRICTED: 'warning', DISABLED: 'neutral' } as const;

function ResultField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium break-words text-slate-900 dark:text-slate-100">{children ?? '—'}</dd>
    </div>
  );
}

export function ResultCard({ result }: { result: VerificationResult }) {
  const calendar = usePrefs((s) => s.calendar);
  const locale = usePrefs((s) => s.locale);
  const ok = result.status === 'VERIFIED' && result.checks.every((c) => c.ok);
  const bad = ['MISMATCH', 'NOT_FOUND', 'ERROR'].includes(result.status) || result.checks.some((c) => !c.ok);
  return (
    <Card
      className={cn(
        'overflow-hidden',
        ok && 'ring-2 ring-green-500 dark:ring-green-500',
        bad && 'ring-2 ring-red-500 dark:ring-red-500',
      )}
    >
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 px-5 py-4',
          ok ? 'bg-green-50 dark:bg-green-500/10' : bad ? 'bg-red-50 dark:bg-red-500/10' : 'bg-slate-50 dark:bg-slate-800/50',
        )}
      >
        <div>
          <p className="text-xs tracking-wide text-slate-500 uppercase">Bank says</p>
          <p className="mt-0.5 text-2xl font-semibold">
            {ok ? '✓ Payment confirmed' : bad ? '✕ Do not accept' : 'Could not confirm'}
          </p>
        </div>
        <VerificationBadge status={result.status} large />
      </div>
      <CardBody>
        {result.error && <p className="mb-3 text-sm text-red-700 dark:text-red-400">{result.error}</p>}
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <ResultField label="Amount">{result.amount ? formatMoney(result.amount, { currency: result.currency ?? 'ETB' }) : null}</ResultField>
          <ResultField label="Reference">
            <span className="font-mono">{result.reference}</span>
          </ResultField>
          <ResultField label="Date">{result.date ? formatDateTime(result.date, calendar, locale) : null}</ResultField>
          <ResultField label="Payer">
            {result.payerName}
            {result.payerAccount && <span className="block text-xs font-normal text-slate-500">{result.payerAccount}</span>}
          </ResultField>
          <ResultField label="Receiver">
            {result.receiverName}
            {result.receiverAccount && <span className="block text-xs font-normal text-slate-500">{result.receiverAccount}</span>}
          </ResultField>
          <ResultField label="Reason">{result.reason}</ResultField>
        </dl>
        {result.checks.length > 0 && (
          <ul className="mt-4 space-y-1 border-t border-slate-200 pt-3 dark:border-slate-800">
            {result.checks.map((c) => (
              <li key={c.name} className="flex items-start gap-2 text-sm">
                <span aria-hidden="true" className={c.ok ? 'text-green-600' : 'text-red-600'}>
                  {c.ok ? '✓' : '✕'}
                </span>
                <span>
                  {c.name.replaceAll('_', ' ').toLowerCase()}
                  <span className="sr-only">{c.ok ? ' passed' : ' failed'}</span>
                  {c.detail && <span className="block text-xs text-slate-500">{c.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-slate-500">
          {result.sourceUrl && (
            <a href={result.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-teal-700 hover:underline dark:text-teal-400">
              Official receipt ↗
            </a>
          )}
          {result.cached && <span>cached result</span>}
          {result.durationMs !== null && <span>{result.durationMs} ms</span>}
          {result.receiptSha256 && <span className="font-mono">sha256 {result.receiptSha256.slice(0, 12)}…</span>}
        </div>
      </CardBody>
    </Card>
  );
}

function ProviderHint({ provider }: { provider: VerificationProvider | undefined }) {
  if (!provider) {
    return <p className="text-xs text-slate-500">Paste a receipt link or QR text and the bank is detected automatically.</p>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
      <Badge tone={providerStatusTone[provider.status]}>{provider.status.replace('_', ' ').toLowerCase()}</Badge>
      {provider.inputHint && <span>{provider.inputHint}</span>}
      {provider.status === 'GEO_RESTRICTED' && <span>Works only from servers in Ethiopia.</span>}
    </div>
  );
}

export function VerifyPage() {
  const t = useT();
  const { shop } = useCurrentShop();
  const [mode, setMode] = useState<Mode>('reference');
  const [form, setForm] = useState({ provider: '', reference: '', accountSuffix: '', phoneNumber: '', receiptUrl: '', qrData: '', expectedAmount: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const providers = useQuery({ queryKey: qk.providers, queryFn: verificationApi.providers, staleTime: 10 * 60_000 });
  const selected = providers.data?.find((p) => p.id === form.provider);

  const history = useInfiniteQuery({
    queryKey: qk.verifications(shop?.id ?? 'none'),
    queryFn: ({ pageParam }) => verificationApi.history(shop?.id as string, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: Boolean(shop),
  });

  const verify = useMutation({
    mutationFn: (body: VerifyRequest) => verificationApi.verify(body),
    onSuccess: () => {
      if (shop) void queryClient.invalidateQueries({ queryKey: qk.verifications(shop.id) });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const body: VerifyRequest = { shopId: shop?.id };
    if (form.provider) body.provider = form.provider;
    if (mode === 'reference') {
      if (!form.provider) errs.provider = 'Choose the bank or wallet';
      if (!form.reference.trim()) errs.reference = 'Enter the transaction reference';
      body.reference = form.reference.trim().toUpperCase();
      if (selected?.requiresAccount) {
        const digits = form.accountSuffix.replace(/\D/g, '');
        if (!digits || (selected.accountDigits && digits.length !== selected.accountDigits)) {
          errs.accountSuffix = `Enter the last ${selected.accountDigits ?? ''} digits of the account`.replace('  ', ' ');
        }
        body.accountSuffix = digits;
      }
      if (selected?.requiresPhone) {
        const phone = normalizeEthiopianPhone(form.phoneNumber);
        if (!phone) errs.phoneNumber = 'Enter the payer phone number';
        body.phoneNumber = phone ?? undefined;
      }
    } else if (mode === 'link') {
      if (!/^https?:\/\//i.test(form.receiptUrl.trim())) errs.receiptUrl = 'Paste the full receipt link (https://…)';
      body.receiptUrl = form.receiptUrl.trim();
    } else {
      if (!form.qrData.trim()) errs.qrData = 'Paste the scanned QR content';
      body.qrData = form.qrData.trim();
    }
    if (form.expectedAmount.trim()) {
      const amt = parseMoneyInput(form.expectedAmount);
      if (!amt) errs.expectedAmount = 'Enter a valid amount';
      else body.expectedAmount = amt;
    }
    setErrors(errs);
    if (Object.keys(errs).length === 0) verify.mutate(body);
  }

  const historyItems = history.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title={t('verify.title')} subtitle={t('verify.subtitle')} />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardBody>
            <div role="tablist" aria-label="Input type" className="mb-4 grid grid-cols-3 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {(
                [
                  ['reference', 'Reference'],
                  ['link', 'Receipt link'],
                  ['qr', 'QR text'],
                ] as [Mode, string][]
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => setMode(m)}
                  className={cn(
                    'rounded-md px-2 py-1.5 text-sm font-medium',
                    mode === m ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-50' : 'text-slate-600 dark:text-slate-400',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <form className="space-y-4" onSubmit={submit} noValidate>
              <div className="space-y-1">
                <Select
                  label={t('common.provider')}
                  value={form.provider}
                  error={errors.provider}
                  onChange={(e) => setForm({ ...form, provider: e.target.value })}
                >
                  <option value="">{mode === 'reference' ? 'Choose…' : t('verify.autoDetect')}</option>
                  {providers.data?.map((p) => (
                    <option key={p.id} value={p.id} disabled={p.status === 'DISABLED'}>
                      {p.name}
                      {p.status !== 'WORKING' ? ` (${p.status.replace('_', ' ').toLowerCase()})` : ''}
                    </option>
                  ))}
                </Select>
                <ProviderHint provider={selected} />
                <InlineError error={providers.error} />
              </div>

              {mode === 'reference' && (
                <>
                  <Input
                    label={t('common.reference')}
                    placeholder="e.g. FT24345ABCDE"
                    autoCapitalize="characters"
                    value={form.reference}
                    error={errors.reference}
                    onChange={(e) => setForm({ ...form, reference: e.target.value })}
                  />
                  {selected?.requiresAccount && (
                    <Input
                      label={`Account – last ${selected.accountDigits ?? ''} digits`}
                      inputMode="numeric"
                      value={form.accountSuffix}
                      error={errors.accountSuffix}
                      hint="Of the receiving (your) account unless the bank's hint says otherwise."
                      onChange={(e) => setForm({ ...form, accountSuffix: e.target.value })}
                    />
                  )}
                  {selected?.requiresPhone && (
                    <Input
                      label="Payer phone number"
                      type="tel"
                      inputMode="tel"
                      value={form.phoneNumber}
                      error={errors.phoneNumber}
                      onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })}
                    />
                  )}
                </>
              )}
              {mode === 'link' && (
                <Input
                  label="Receipt link"
                  type="url"
                  placeholder="https://…"
                  value={form.receiptUrl}
                  error={errors.receiptUrl}
                  hint="The server only extracts the reference; it never opens links you paste."
                  onChange={(e) => setForm({ ...form, receiptUrl: e.target.value })}
                />
              )}
              {mode === 'qr' && (
                <Textarea
                  label="QR content"
                  value={form.qrData}
                  error={errors.qrData}
                  hint="Scan the receipt QR with any scanner app and paste the text here."
                  onChange={(e) => setForm({ ...form, qrData: e.target.value })}
                />
              )}
              <Input
                label={`Expected amount (${t('common.optional')})`}
                inputMode="decimal"
                value={form.expectedAmount}
                error={errors.expectedAmount}
                hint="If set, the bank amount must match."
                onChange={(e) => setForm({ ...form, expectedAmount: e.target.value })}
              />
              <InlineError error={verify.error} />
              <Button type="submit" size="lg" className="w-full" loading={verify.isPending}>
                {t('verify.submit')}
              </Button>
            </form>
          </CardBody>
        </Card>

        <div className="space-y-6 lg:col-span-3">
          {verify.data ? (
            <ResultCard result={verify.data} />
          ) : (
            <Card>
              <EmptyState icon="🧾" title="No receipt checked yet" body="Results come straight from the bank's official receipt page; screenshots and SMS alone prove nothing." />
            </Card>
          )}

          <Card>
            <CardHeader title="Recent checks" />
            {historyItems.length === 0 ? (
              <p className="px-5 py-6 text-sm text-slate-500">No verifications for this shop yet.</p>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {historyItems.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium">
                        {v.provider ?? '—'} · <span className="font-mono">{v.reference ?? '—'}</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {v.payerName ?? 'Unknown payer'} · {relativeTime(v.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {v.amount && <span className="font-semibold tabular-nums">{formatMoney(v.amount)}</span>}
                      <VerificationBadge status={v.status} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {history.hasNextPage && (
              <div className="border-t border-slate-200 p-3 text-center dark:border-slate-800">
                <Button variant="ghost" size="sm" onClick={() => void history.fetchNextPage()} loading={history.isFetchingNextPage}>
                  {t('common.loadMore')}
                </Button>
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
