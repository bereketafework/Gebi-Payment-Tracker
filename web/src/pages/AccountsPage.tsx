import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { Dialog } from '../components/ui/Dialog';
import { Input, Select, Switch } from '../components/ui/Field';
import { PageSpinner } from '../components/ui/Spinner';
import { EmptyState, ErrorState, InlineError } from '../components/ui/States';
import { useT } from '../i18n';
import { canManage, useCurrentShop } from '../hooks/useShops';
import { accountsApi } from '../lib/api/endpoints';
import type { ShopAccount } from '../lib/api/types';
import { KNOWN_PROVIDERS, providerName } from '../lib/providers';
import { qk, queryClient } from '../lib/query-client';

type Draft = Omit<ShopAccount, 'id'>;
const EMPTY: Draft = { provider: 'cbe', label: '', accountSuffix: '', holderName: null, active: true };

function AccountDialog({ shopId, account, onClose }: { shopId: string; account: ShopAccount | 'new' | null; onClose: () => void }) {
  const t = useT();
  const [draft, setDraft] = useState<Draft>(() =>
    account && account !== 'new'
      ? { provider: account.provider, label: account.label, accountSuffix: account.accountSuffix, holderName: account.holderName, active: account.active }
      : EMPTY,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (d: Draft) => (account && account !== 'new' ? accountsApi.update(shopId, account.id, d) : accountsApi.create(shopId, d)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.accounts(shopId) });
      onClose();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!draft.label.trim()) errs.label = 'Give the account a name';
    if (!/^\d{4,8}$/.test(draft.accountSuffix.trim())) errs.accountSuffix = 'Last 4–8 digits of the account / wallet number';
    setErrors(errs);
    if (!Object.keys(errs).length) {
      save.mutate({ ...draft, label: draft.label.trim(), accountSuffix: draft.accountSuffix.trim(), holderName: draft.holderName?.trim() || null });
    }
  }

  return (
    <Dialog
      open={account !== null}
      onClose={onClose}
      title={account === 'new' ? 'Add account' : 'Edit account'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="account-form" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="account-form" className="space-y-4" onSubmit={submit} noValidate>
        <Select label={t('common.provider')} value={draft.provider} onChange={(e) => setDraft({ ...draft, provider: e.target.value })}>
          {KNOWN_PROVIDERS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </Select>
        <Input label="Name" placeholder="e.g. Main CBE account" value={draft.label} error={errors.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
        <Input
          label="Account number – last digits"
          inputMode="numeric"
          value={draft.accountSuffix}
          error={errors.accountSuffix}
          hint="Used to check that a verified payment went to this account. Never enter the full number."
          onChange={(e) => setDraft({ ...draft, accountSuffix: e.target.value.replace(/\D/g, '') })}
        />
        <Input
          label="Account holder name (as the bank shows it)"
          value={draft.holderName ?? ''}
          onChange={(e) => setDraft({ ...draft, holderName: e.target.value })}
          hint="Optional; also matched against the bank receipt."
        />
        <Switch checked={draft.active} onChange={(active) => setDraft({ ...draft, active })} label="Active" description="Inactive accounts are ignored for matching." />
        <InlineError error={save.error} />
      </form>
    </Dialog>
  );
}

export function AccountsPage() {
  const t = useT();
  const { shop } = useCurrentShop();
  const [editing, setEditing] = useState<ShopAccount | 'new' | null>(null);
  const accounts = useQuery({ queryKey: qk.accounts(shop?.id ?? 'none'), queryFn: () => accountsApi.list(shop?.id as string), enabled: Boolean(shop) });
  const remove = useMutation({
    mutationFn: (id: string) => accountsApi.remove(shop?.id as string, id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.accounts(shop?.id as string) }),
  });

  if (!shop) return <PageSpinner />;
  if (!canManage(shop.myRole)) return <EmptyState title="Only owners and managers can manage accounts." />;

  return (
    <>
      <PageHeader
        title={t('nav.accounts')}
        subtitle="Bank accounts and wallets whose SMS alerts are captured for this shop."
        actions={<Button onClick={() => setEditing('new')}>+ Add account</Button>}
      />
      <Card>
        {accounts.isLoading ? (
          <PageSpinner />
        ) : accounts.error ? (
          <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
        ) : (accounts.data ?? []).length === 0 ? (
          <EmptyState icon="🏦" title="No accounts yet" body="Add the accounts customers pay into so verification can confirm the money reached you." />
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {accounts.data?.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    {a.label} {!a.active && <Badge>Inactive</Badge>}
                  </p>
                  <p className="text-xs text-slate-500">
                    {providerName(a.provider)} · …{a.accountSuffix}
                    {a.holderName ? ` · ${a.holderName}` : ''}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => setEditing(a)}>
                  {t('common.edit')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (window.confirm(`Delete ${a.label}?`)) remove.mutate(a.id);
                  }}
                >
                  {t('common.delete')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing !== null && <AccountDialog key={editing === 'new' ? 'new' : editing.id} shopId={shop.id} account={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
