import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '../components/ui/Button';
import { Card, CardBody, PageHeader } from '../components/ui/Card';
import { Input } from '../components/ui/Field';
import { InlineError } from '../components/ui/States';
import { useT } from '../i18n';
import { shopsApi } from '../lib/api/endpoints';
import type { Shop } from '../lib/api/types';
import { qk, queryClient } from '../lib/query-client';
import { usePrefs } from '../stores/prefs';

export function CreateShopForm({ onCreated }: { onCreated?: (shop: Shop) => void }) {
  const t = useT();
  const selectShop = usePrefs((s) => s.selectShop);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string>();
  const create = useMutation({
    mutationFn: () => shopsApi.create({ name: name.trim(), description: description.trim() || undefined }),
    onSuccess: (shop) => {
      queryClient.setQueryData<Shop[]>(qk.shops, (old) => [...(old ?? []), shop]);
      void queryClient.invalidateQueries({ queryKey: qk.shops });
      selectShop(shop.id);
      onCreated?.(shop);
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Enter the shop name');
      return;
    }
    setError(undefined);
    create.mutate();
  }
  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      <Input label="Shop name" placeholder="e.g. Bole Mini Market" value={name} error={error} onChange={(e) => setName(e.target.value)} autoFocus />
      <Input label={`Description (${t('common.optional')})`} value={description} onChange={(e) => setDescription(e.target.value)} />
      <InlineError error={create.error} />
      <Button type="submit" loading={create.isPending}>
        {t('nav.createShop')}
      </Button>
    </form>
  );
}

export function CreateShopPage() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <>
      <PageHeader title={t('nav.createShop')} subtitle="You become the owner. Next: link the capture phone, add accounts and invite your staff." />
      <Card className="max-w-xl">
        <CardBody>
          <CreateShopForm onCreated={() => navigate('/settings')} />
        </CardBody>
      </Card>
    </>
  );
}

/** Shown inside the shell when the user has no shop yet. */
export function NoShopScreen() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <PageHeader title={t('shop.none')} subtitle={t('shop.createHint')} />
      <Card>
        <CardBody>
          <CreateShopForm onCreated={() => navigate('/settings')} />
        </CardBody>
      </Card>
      <p className="text-center text-sm text-slate-600 dark:text-slate-400">
        Waiting for an owner?{' '}
        <Link to="/invitations" className="font-medium text-teal-700 hover:underline dark:text-teal-400">
          {t('nav.invitations')}
        </Link>
      </p>
    </div>
  );
}
