import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ShareRuleEditor } from '../components/ShareRuleEditor';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { Dialog } from '../components/ui/Dialog';
import { Input, Select } from '../components/ui/Field';
import { PageSpinner, Spinner } from '../components/ui/Spinner';
import { EmptyState, ErrorState, InlineError } from '../components/ui/States';
import { useT } from '../i18n';
import { canManage, useCurrentShop } from '../hooks/useShops';
import { describePolicy, isOpenPolicy } from '../lib/sharing-policy';
import { accountsApi, authApi, membersApi } from '../lib/api/endpoints';
import { ROLES, type Member, type PublicUser, type Role, type ShareRule } from '../lib/api/types';
import { qk, queryClient } from '../lib/query-client';
import { useAuth } from '../stores/auth';
import { toast } from '../stores/toast';

const roleInfo: Record<Role, string> = {
  OWNER: 'Full control, including deleting the shop.',
  MANAGER: 'Manages members, rules, devices and settings.',
  CASHIER: 'Sees payments shared by their rule; can verify receipts.',
  VIEWER: 'Read-only access to shared payments.',
};

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
  return (
    <span aria-hidden="true" className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-teal-100 text-sm font-semibold text-teal-800 dark:bg-teal-500/15 dark:text-teal-200">
      {initials || '?'}
    </span>
  );
}

function InviteDialog({ shopId, myRole, open, onClose }: { shopId: string; myRole: Role; open: boolean; onClose: () => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<PublicUser | null>(null);
  const [role, setRole] = useState<Role>('CASHIER');
  const debounced = useDebounced(q.trim(), 350);
  const search = useQuery({
    queryKey: ['users', 'search', debounced],
    queryFn: () => authApi.searchUsers(debounced),
    enabled: open && debounced.length >= 3,
    staleTime: 30_000,
  });
  const invite = useMutation({
    mutationFn: () => membersApi.invite(shopId, { userId: picked?.id as string, role }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.members(shopId) });
      toast.success('Invitation sent', `${picked?.fullName} must accept it in their Gebi app.`);
      setPicked(null);
      setQ('');
      onClose();
    },
  });
  // Managers may only invite cashiers and viewers (contract §4.3).
  const allowedRoles = ROLES.filter((r) => myRole === 'OWNER' || r === 'CASHIER' || r === 'VIEWER');

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('members.invite')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!picked} loading={invite.isPending} onClick={() => invite.mutate()}>
            {t('members.invite')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Input
          label={t('members.searchUser')}
          placeholder="0911…, name@example.com or username"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPicked(null);
          }}
          hint="Phone and email must match exactly; usernames match from the start (min. 3 characters)."
          autoFocus
        />
        {debounced.length >= 3 && (
          <div className="rounded-lg ring-1 ring-slate-200 dark:ring-slate-700">
            {search.isFetching ? (
              <div className="p-4">
                <Spinner label="Searching…" />
              </div>
            ) : search.error ? (
              <InlineError error={search.error} />
            ) : (search.data ?? []).length === 0 ? (
              <p className="p-4 text-sm text-slate-500">No Gebi user found. Ask them to register first.</p>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800" role="listbox" aria-label="Users">
                {search.data?.map((u) => (
                  <li key={u.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={picked?.id === u.id}
                      onClick={() => setPicked(u)}
                      className={
                        'flex w-full items-center gap-3 px-3 py-2 text-left ' +
                        (picked?.id === u.id ? 'bg-teal-50 dark:bg-teal-500/15' : 'hover:bg-slate-50 dark:hover:bg-slate-800')
                      }
                    >
                      <Avatar name={u.fullName} />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{u.fullName}</span>
                        <span className="block text-xs text-slate-500">
                          {u.username ? `@${u.username} · ` : ''}
                          {u.phoneMasked}
                        </span>
                      </span>
                      {picked?.id === u.id && <span className="ml-auto text-teal-700">✓</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <Select label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)} hint={roleInfo[role]}>
          {allowedRoles.map((r) => (
            <option key={r} value={r}>
              {r.charAt(0) + r.slice(1).toLowerCase()}
            </option>
          ))}
        </Select>
        <p className="text-xs text-slate-500">
          New members get a default sharing rule (money in only, balance hidden). You can change it after they accept.
        </p>
        <InlineError error={invite.error} />
      </div>
    </Dialog>
  );
}

export function MembersPage() {
  const t = useT();
  const { shop } = useCurrentShop();
  const me = useAuth((s) => s.user);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);

  const members = useQuery({ queryKey: qk.members(shop?.id ?? 'none'), queryFn: () => membersApi.list(shop?.id as string), enabled: Boolean(shop) });
  const accounts = useQuery({ queryKey: qk.accounts(shop?.id ?? 'none'), queryFn: () => accountsApi.list(shop?.id as string), enabled: Boolean(shop) });

  const changeRole = useMutation({
    mutationFn: ({ id, role }: { id: string; role: Role }) => membersApi.update(shop?.id as string, id, { role }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.members(shop?.id as string) }),
    onError: (e) => toast.danger('Could not change role', e instanceof Error ? e.message : undefined),
  });
  const remove = useMutation({
    mutationFn: (id: string) => membersApi.remove(shop?.id as string, id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.members(shop?.id as string) }),
    onError: (e) => toast.danger('Could not remove member', e instanceof Error ? e.message : undefined),
  });
  const saveRule = useMutation({
    mutationFn: ({ id, rule }: { id: string; rule: ShareRule }) => membersApi.putRule(shop?.id as string, id, rule),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.members(shop?.id as string) });
      toast.success('Sharing rule saved');
      setEditing(null);
    },
  });

  if (!shop) return <PageSpinner />;
  if (!canManage(shop.myRole)) return <EmptyState title="Only owners and managers can manage members." />;

  const list = (members.data ?? []).filter((m) => m.status !== 'REMOVED' && m.status !== 'DECLINED');
  const assignable = ROLES.filter((r) => shop.myRole === 'OWNER' || r === 'CASHIER' || r === 'VIEWER');

  return (
    <>
      <PageHeader
        title={t('members.title')}
        subtitle="People who receive this shop's payment notifications, and what each of them can see."
        actions={<Button onClick={() => setInviteOpen(true)}>+ {t('members.invite')}</Button>}
      />
      <Card>
        {members.isLoading ? (
          <PageSpinner />
        ) : members.error ? (
          <ErrorState error={members.error} onRetry={() => void members.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState icon="👥" title="No members yet" body="Invite your cashiers so they see payments the moment they arrive." />
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {list.map((m) => {
              const isMe = m.user.id === me?.id;
              const locked = m.role === 'OWNER' || (shop.myRole === 'MANAGER' && m.role === 'MANAGER');
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                  <Avatar name={m.user.fullName} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {m.user.fullName} {isMe && <span className="text-xs text-slate-500">(you)</span>}
                      {m.status === 'INVITED' && <Badge tone="info">Invitation pending</Badge>}
                      {!m.rule.enabled && <Badge>Sharing off</Badge>}
                    </p>
                    <p className="text-xs text-slate-500">
                      {m.user.username ? `@${m.user.username} · ` : ''}
                      {m.user.phoneMasked} · {m.rule.directions.map((d) => t(`dir.${d}`)).join(' & ') || 'nothing'}
                      {m.rule.minAmount ? ` ≥ ${m.rule.minAmount}` : ''}
                      {m.rule.fields.showBalance ? ' · sees balance' : ''}
                    </p>
                  </div>
                  <label className="sr-only" htmlFor={`role-${m.id}`}>
                    Role of {m.user.fullName}
                  </label>
                  <select
                    id={`role-${m.id}`}
                    value={m.role}
                    disabled={locked || isMe || changeRole.isPending}
                    onChange={(e) => changeRole.mutate({ id: m.id, role: e.target.value as Role })}
                    className="rounded-lg border-0 bg-white py-1.5 pr-8 pl-3 text-sm ring-1 ring-slate-300 ring-inset disabled:opacity-60 dark:bg-slate-900 dark:ring-slate-600"
                  >
                    {(locked ? [m.role] : assignable).map((r) => (
                      <option key={r} value={r}>
                        {r.charAt(0) + r.slice(1).toLowerCase()}
                      </option>
                    ))}
                  </select>
                  <Button variant="secondary" size="sm" onClick={() => setEditing(m)}>
                    {t('members.rule')}
                  </Button>
                  {!locked && !isMe && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        if (window.confirm(`Remove ${m.user.fullName} from ${shop.name}?`)) remove.mutate(m.id);
                      }}
                    >
                      {t('common.remove')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <InviteDialog shopId={shop.id} myRole={shop.myRole} open={inviteOpen} onClose={() => setInviteOpen(false)} />
      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={`${t('members.rule')} · ${editing?.user.fullName ?? ''}`} size="lg">
        {editing && (
          <ShareRuleEditor
            key={editing.id}
            initial={editing.rule}
            accounts={accounts.data ?? []}
            smsTemplate={shop.settings.smsTemplate}
            memberName={editing.user.fullName}
            policyNote={editing.role !== 'OWNER' && !isOpenPolicy(shop.settings.sharing) ? describePolicy(shop.settings.sharing) : null}
            saving={saveRule.isPending}
            error={saveRule.error}
            onSave={(rule) => saveRule.mutate({ id: editing.id, rule })}
            onCancel={() => setEditing(null)}
          />
        )}
      </Dialog>
    </>
  );
}
