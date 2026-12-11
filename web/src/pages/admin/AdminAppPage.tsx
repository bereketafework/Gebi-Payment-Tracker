import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader, PageHeader } from '../../components/ui/Card';
import { Input, Textarea } from '../../components/ui/Field';
import { PageSpinner } from '../../components/ui/Spinner';
import { EmptyState, ErrorState, InlineError } from '../../components/ui/States';
import { useT } from '../../i18n';
import { isApiError } from '../../lib/api/client';
import { appApi, itemsOf } from '../../lib/api/endpoints';
import type { AndroidRelease } from '../../lib/api/types';
import { formatDateTime } from '../../lib/dates';
import { qk, queryClient } from '../../lib/query-client';
import { usePrefs } from '../../stores/prefs';
import { toast } from '../../stores/toast';

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Release list. Contract v1 only has `GET /app/android/latest`, so when the admin list endpoint is
 * missing (404/405) we show just the latest release.
 */
async function loadReleases(): Promise<{ releases: AndroidRelease[]; listSupported: boolean }> {
  try {
    const list = itemsOf(await appApi.androidReleases());
    return { releases: [...list].sort((a, b) => b.versionCode - a.versionCode), listSupported: true };
  } catch (e) {
    if (!isApiError(e) || (e.status !== 404 && e.status !== 405)) throw e;
  }
  try {
    return { releases: [await appApi.latestAndroid()], listSupported: false };
  } catch (e) {
    if (isApiError(e) && e.status === 404) return { releases: [], listSupported: false };
    throw e;
  }
}

const EMPTY_FORM = { versionCode: '', versionName: '', url: '', sha256: '', sizeBytes: '', minSupportedVersionCode: '', changelog: '' };

function PublishForm({ latest }: { latest?: AndroidRelease }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState<Partial<Record<keyof typeof EMPTY_FORM, string>>>({});
  const publish = useMutation({
    mutationFn: (body: Omit<AndroidRelease, 'publishedAt'>) => appApi.publishAndroid(body),
    onSuccess: (r) => {
      toast.success(`Published ${r.versionName}`, 'Phones see the update on their next check.');
      setForm(EMPTY_FORM);
      void queryClient.invalidateQueries({ queryKey: qk.androidReleases });
    },
  });
  const set = (k: keyof typeof EMPTY_FORM) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: typeof errors = {};
    const code = Number(form.versionCode);
    const min = form.minSupportedVersionCode ? Number(form.minSupportedVersionCode) : 1;
    if (!Number.isInteger(code) || code < 1) errs.versionCode = 'A positive integer';
    else if (latest && code <= latest.versionCode) errs.versionCode = `Must be greater than the current ${latest.versionCode}`;
    if (!form.versionName.trim()) errs.versionName = 'Required, e.g. 1.4.0';
    try {
      const u = new URL(form.url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
    } catch {
      errs.url = 'A full download URL';
    }
    if (!/^[a-f0-9]{64}$/i.test(form.sha256.trim())) errs.sha256 = '64 hex characters (sha256sum of the APK)';
    const size = Number(form.sizeBytes);
    if (!Number.isInteger(size) || size <= 0) errs.sizeBytes = 'APK size in bytes';
    if (!Number.isInteger(min) || min < 1 || (Number.isInteger(code) && min > code)) errs.minSupportedVersionCode = 'Between 1 and the new version code';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    publish.mutate({
      versionCode: code,
      versionName: form.versionName.trim(),
      url: form.url.trim(),
      sha256: form.sha256.trim().toLowerCase(),
      sizeBytes: size,
      minSupportedVersionCode: min,
      changelog: form.changelog.trim(),
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        CI normally publishes releases automatically. Use this to register an APK you uploaded by hand.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Version code" inputMode="numeric" value={form.versionCode} onChange={set('versionCode')} error={errors.versionCode} />
        <Input label="Version name" value={form.versionName} onChange={set('versionName')} error={errors.versionName} placeholder="1.4.0" />
        <Input label="Download URL" value={form.url} onChange={set('url')} error={errors.url} wrapperClassName="sm:col-span-2" placeholder="https://…/gebi-1.4.0.apk" />
        <Input label="SHA-256" value={form.sha256} onChange={set('sha256')} error={errors.sha256} wrapperClassName="sm:col-span-2" className="font-mono" />
        <Input label="Size (bytes)" inputMode="numeric" value={form.sizeBytes} onChange={set('sizeBytes')} error={errors.sizeBytes} />
        <Input
          label="Minimum supported version code"
          inputMode="numeric"
          value={form.minSupportedVersionCode}
          onChange={set('minSupportedVersionCode')}
          error={errors.minSupportedVersionCode}
          hint="Older apps are forced to update."
        />
      </div>
      <Textarea label="Changelog" rows={4} value={form.changelog} onChange={set('changelog')} />
      <InlineError error={publish.error} />
      <Button type="submit" loading={publish.isPending}>
        Publish release
      </Button>
    </form>
  );
}

export function AdminAppPage() {
  const t = useT();
  const calendar = usePrefs((s) => s.calendar);
  const releases = useQuery({ queryKey: qk.androidReleases, queryFn: loadReleases });
  const latest = releases.data?.releases[0];
  return (
    <>
      <PageHeader title={t('nav.adminApp')} subtitle="Self-hosted Android APK releases served to the capture and staff apps." />
      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <Card>
          <CardHeader
            title="Releases"
            subtitle={releases.data && !releases.data.listSupported ? 'The server only exposes the latest release.' : undefined}
          />
          {releases.isLoading ? (
            <PageSpinner />
          ) : releases.error ? (
            <ErrorState error={releases.error} onRetry={() => void releases.refetch()} />
          ) : !latest ? (
            <EmptyState icon="📦" title="No releases yet" body="Publish the first APK from CI or with the form." />
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {releases.data?.releases.map((r, i) => (
                <li key={r.versionCode} className="space-y-1 px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{r.versionName}</span>
                    <span className="font-mono text-xs text-slate-500">code {r.versionCode}</span>
                    {i === 0 && <Badge tone="good">Latest</Badge>}
                    {r.minSupportedVersionCode > 1 && <Badge tone="warning">Forces update below {r.minSupportedVersionCode}</Badge>}
                  </div>
                  <p className="text-xs text-slate-500">
                    {formatDateTime(r.publishedAt, calendar)} · {formatBytes(r.sizeBytes)} ·{' '}
                    <a href={r.url} className="font-medium text-teal-700 hover:underline dark:text-teal-400" rel="noreferrer">
                      Download APK
                    </a>
                  </p>
                  <p className="break-all font-mono text-[11px] text-slate-500">sha256 {r.sha256}</p>
                  {r.changelog && <p className="whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">{r.changelog}</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title="Publish a release" />
          <CardBody>
            <PublishForm latest={latest} />
          </CardBody>
        </Card>
      </div>
    </>
  );
}
