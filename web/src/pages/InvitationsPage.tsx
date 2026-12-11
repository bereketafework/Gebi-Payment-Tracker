import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { PageSpinner } from '../components/ui/Spinner';
import { EmptyState, ErrorState, InlineError } from '../components/ui/States';
import { useT } from '../i18n';
import { invitationsApi } from '../lib/api/endpoints';
import { relativeTime } from '../lib/dates';
import { qk, queryClient } from '../lib/query-client';
import { usePrefs } from '../stores/prefs';
import { toast } from '../stores/toast';

export function InvitationsPage() {
  const t = useT();
  const selectShop = usePrefs((s) => s.selectShop);
  const invitations = useQuery({ queryKey: qk.invitations, queryFn: invitationsApi.mine });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: qk.invitations });
    void queryClient.invalidateQueries({ queryKey: qk.shops });
  };
  const accept = useMutation({
    mutationFn: (id: string) => invitationsApi.accept(id),
    onSuccess: (member) => {
      refresh();
      selectShop(member.shopId);
      toast.success('Invitation accepted', member.shop ? `You now receive payments from ${member.shop.name}.` : undefined);
    },
  });
  const decline = useMutation({ mutationFn: (id: string) => invitationsApi.decline(id), onSuccess: refresh });

  return (
    <>
      <PageHeader title={t('invitations.title')} />
      <Card>
        {invitations.isLoading ? (
          <PageSpinner />
        ) : invitations.error ? (
          <ErrorState error={invitations.error} onRetry={() => void invitations.refetch()} />
        ) : (invitations.data ?? []).length === 0 ? (
          <EmptyState icon="✉" title={t('invitations.empty')} />
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {invitations.data?.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{m.shop?.name ?? 'A shop'}</p>
                  <p className="text-xs text-slate-500">
                    Role: {m.role.toLowerCase()} · invited {relativeTime(m.createdAt)} · you will receive{' '}
                    {m.rule.directions.map((d) => t(`dir.${d}`).toLowerCase()).join(' & ') || 'no'} notifications
                    {m.rule.minAmount ? ` from ${m.rule.minAmount}` : ''}
                  </p>
                </div>
                <Button size="sm" onClick={() => accept.mutate(m.id)} loading={accept.isPending && accept.variables === m.id}>
                  {t('common.accept')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => decline.mutate(m.id)} loading={decline.isPending && decline.variables === m.id}>
                  {t('common.decline')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="px-5 pb-4">
          <InlineError error={accept.error ?? decline.error} />
        </div>
      </Card>
    </>
  );
}
