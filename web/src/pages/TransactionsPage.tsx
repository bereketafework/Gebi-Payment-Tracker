import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { TransactionDrawer } from '../components/tx/TransactionDrawer';
import { TransactionRow } from '../components/tx/TransactionRow';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { Dialog } from '../components/ui/Dialog';
import { Input, Select } from '../components/ui/Field';
import { PageSpinner } from '../components/ui/Spinner';
import { EmptyState, ErrorState, InlineError } from '../components/ui/States';
import { useT } from '../i18n';
import { canManage, useCurrentShop } from '../hooks/useShops';
import { useTransactionList } from '../hooks/useTransactions';
import { transactionsApi } from '../lib/api/endpoints';
import {
  DIRECTIONS,
  VERIFICATION_STATUSES,
  type Direction,
  type TransactionFilters,
  type VerificationStatus,
} from '../lib/api/types';
import { dateInputToIso } from '../lib/dates';
import { parseMoneyInput } from '../lib/money';
import { KNOWN_PROVIDERS } from '../lib/providers';
import { qk, queryClient } from '../lib/query-client';
import { toast } from '../stores/toast';

interface FilterForm {
  direction: '' | Direction;
  provider: string;
  status: '' | VerificationStatus;
  from: string;
  to: string;
  q: string;
  minAmount: string;
  maxAmount: string;
}

const EMPTY: FilterForm = { direction: '', provider: '', status: '', from: '', to: '', q: '', minAmount: '', maxAmount: '' };

function toFilters(f: FilterForm): TransactionFilters {
  return {
    direction: f.direction || undefined,
    provider: f.provider || undefined,
    status: f.status || undefined,
    from: f.from ? dateInputToIso(f.from) : undefined,
    to: f.to ? dateInputToIso(f.to, true) : undefined,
    q: f.q.trim() || undefined,
    minAmount: parseMoneyInput(f.minAmount) ?? undefined,
    maxAmount: parseMoneyInput(f.maxAmount) ?? undefined,
  };
}

function ManualTransactionDialog({ shopId, open, onClose }: { shopId: string; open: boolean; onClose: () => void }) {
  const t = useT();
  const [form, setForm] = useState({ provider: 'cbe', direction: 'CREDIT' as Direction, amount: '', reference: '', counterparty: '', reason: '' });
  const [amountError, setAmountError] = useState<string>();
  const create = useMutation({
    mutationFn: () =>
      transactionsApi.manual(shopId, {
        provider: form.provider,
        direction: form.direction,
        amount: parseMoneyInput(form.amount) as string,
        reference: form.reference.trim() || undefined,
        counterparty: form.counterparty.trim() || undefined,
        reason: form.reason.trim() || undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.transactions(shopId) });
      void queryClient.invalidateQueries({ queryKey: qk.statsAll(shopId) });
      toast.success('Transaction added');
      setForm({ ...form, amount: '', reference: '', counterparty: '', reason: '' });
      onClose();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!parseMoneyInput(form.amount)) {
      setAmountError('Enter a valid amount');
      return;
    }
    setAmountError(undefined);
    create.mutate();
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('tx.addManual')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="manual-tx" loading={create.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="manual-tx" className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
        <p className="text-sm text-slate-600 sm:col-span-2 dark:text-slate-400">
          For cash payments or an SMS the capture phone missed. Manual entries are marked and verified like any other.
        </p>
        <Select label={t('common.provider')} value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
          <option value="cash">Cash</option>
          {KNOWN_PROVIDERS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </Select>
        <Select label="Direction" value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as Direction })}>
          {DIRECTIONS.map((d) => (
            <option key={d} value={d}>
              {t(`dir.${d}`)}
            </option>
          ))}
        </Select>
        <Input label={t('common.amount')} inputMode="decimal" value={form.amount} error={amountError} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
        <Input label={t('common.reference')} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
        <Input label={t('tx.counterparty')} value={form.counterparty} onChange={(e) => setForm({ ...form, counterparty: e.target.value })} />
        <Input label={t('tx.reason')} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        <div className="sm:col-span-2">
          <InlineError error={create.error} />
        </div>
      </form>
    </Dialog>
  );
}

export function TransactionsPage() {
  const t = useT();
  const { shop } = useCurrentShop();
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState<FilterForm>(EMPTY);
  const [applied, setApplied] = useState<FilterForm>(EMPTY);
  const [manualOpen, setManualOpen] = useState(false);
  const filters = useMemo(() => toFilters(applied), [applied]);
  const list = useTransactionList(shop?.id, filters);
  const sentinel = useRef<HTMLDivElement>(null);
  const openTxId = params.get('tx');

  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const openTx = items.find((tx) => tx.id === openTxId) ?? null;

  // Infinite scroll: load the next page when the sentinel enters the viewport.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) void fetchNextPage();
    });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  if (!shop) return <PageSpinner />;
  const manage = canManage(shop.myRole);
  const activeCount = Object.values(applied).filter(Boolean).length;

  return (
    <>
      <PageHeader
        title={t('nav.transactions')}
        subtitle={manage ? 'Every transaction captured for this shop.' : 'Transactions shared with you by your sharing rule.'}
        actions={manage && <Button onClick={() => setManualOpen(true)}>+ {t('tx.addManual')}</Button>}
      />

      <Card className="mb-4">
        <form
          className="grid grid-cols-2 gap-3 p-4 md:grid-cols-4 xl:grid-cols-9"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(draft);
          }}
          aria-label={t('tx.filters')}
        >
          <Input
            wrapperClassName="col-span-2"
            label={t('common.search')}
            placeholder="Name, reference…"
            value={draft.q}
            onChange={(e) => setDraft({ ...draft, q: e.target.value })}
          />
          <Select label="Direction" value={draft.direction} onChange={(e) => setDraft({ ...draft, direction: e.target.value as FilterForm['direction'] })}>
            <option value="">{t('common.all')}</option>
            {DIRECTIONS.map((d) => (
              <option key={d} value={d}>
                {t(`dir.${d}`)}
              </option>
            ))}
          </Select>
          <Select label={t('common.provider')} value={draft.provider} onChange={(e) => setDraft({ ...draft, provider: e.target.value })}>
            <option value="">{t('common.all')}</option>
            {KNOWN_PROVIDERS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.shortName}
              </option>
            ))}
          </Select>
          <Select label="Verification" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as FilterForm['status'] })}>
            <option value="">{t('common.all')}</option>
            {VERIFICATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`vs.${s}`)}
              </option>
            ))}
          </Select>
          <Input label={t('common.from')} type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
          <Input label={t('common.to')} type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
          <Input label="Min amount" inputMode="decimal" value={draft.minAmount} onChange={(e) => setDraft({ ...draft, minAmount: e.target.value })} />
          <Input label="Max amount" inputMode="decimal" value={draft.maxAmount} onChange={(e) => setDraft({ ...draft, maxAmount: e.target.value })} />
          <div className="col-span-2 flex items-end gap-2 md:col-span-4 xl:col-span-9">
            <Button type="submit">Apply filters</Button>
            {activeCount > 0 && (
              <Button
                variant="ghost"
                onClick={() => {
                  setDraft(EMPTY);
                  setApplied(EMPTY);
                }}
              >
                Clear ({activeCount})
              </Button>
            )}
          </div>
        </form>
      </Card>

      <Card className={list.isFetching && !list.isFetchingNextPage ? 'transition-opacity [&>ul]:opacity-60' : undefined}>
        {list.isLoading ? (
          <PageSpinner />
        ) : list.error && items.length === 0 ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon="🔍" title={t('tx.empty')} />
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {items.map((tx) => (
              <TransactionRow key={tx.id} tx={tx} showDate onOpen={(x) => setParams({ tx: x.id })} />
            ))}
          </ul>
        )}
        <div ref={sentinel} className="h-1" aria-hidden="true" />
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
        transactionId={openTxId}
        initial={openTx}
        canManage={manage}
        onClose={() => setParams({})}
      />
      {manage && <ManualTransactionDialog shopId={shop.id} open={manualOpen} onClose={() => setManualOpen(false)} />}
    </>
  );
}
