import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { buttonClasses } from '../components/ui/button-classes';
import { PageSpinner } from '../components/ui/Spinner';
import { EmptyState, ErrorState } from '../components/ui/States';
import { useT } from '../i18n';
import { isApiError } from '../lib/api/client';
import { appApi } from '../lib/api/endpoints';
import type { AndroidRelease } from '../lib/api/types';
import { formatBytes } from '../lib/bytes';
import { formatDate } from '../lib/dates';
import { qk } from '../lib/query-client';
import { useAuth } from '../stores/auth';
import { usePrefs } from '../stores/prefs';
import { AuthLayout } from './auth/AuthLayout';

/** The newest published APK, or null when nothing is published yet (the API answers 404). */
async function loadLatest(): Promise<AndroidRelease | null> {
  try {
    return await appApi.latestAndroid();
  } catch (e) {
    if (isApiError(e) && e.status === 404) return null;
    throw e;
  }
}

const isAndroid = typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);

const linkClass = 'font-medium text-teal-700 hover:underline dark:text-teal-400';

function ReleaseDetails({ release }: { release: AndroidRelease }) {
  const t = useT();
  const calendar = usePrefs((s) => s.calendar);
  const locale = usePrefs((s) => s.locale);
  const released = t('download.released', { date: formatDate(release.publishedAt, calendar, locale) });

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600 dark:text-slate-400">{t('download.intro')}</p>

      <div>
        {/* Served by Caddy from /downloads/, outside the SPA (see the service worker denylist). */}
        <a href={release.url} download className={buttonClasses('primary', 'lg', 'w-full')}>
          <span aria-hidden="true">⬇</span>
          {t('download.button', { version: release.versionName })}
        </a>
        <p className="mt-2 text-center text-xs text-slate-500 dark:text-slate-400">
          {release.sizeBytes ? `${released} · ${formatBytes(release.sizeBytes)}` : released}
        </p>
      </div>

      {!isAndroid && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-600/20 ring-inset dark:bg-amber-500/10 dark:text-amber-200">
          {t('download.notAndroid')}{' '}
          <span className="font-mono font-medium break-all">{`${window.location.origin}/download`}</span>
        </p>
      )}

      <section>
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">{t('download.howTo')}</h3>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-slate-700 dark:text-slate-300">
          <li>{t('download.step1')}</li>
          <li>{t('download.step2')}</li>
          <li>{t('download.step3')}</li>
        </ol>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">{t('download.updates')}</p>
      </section>

      {release.changelog && (
        <section>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">{t('download.whatsNew')}</h3>
          <p className="mt-2 text-sm whitespace-pre-wrap text-slate-700 dark:text-slate-300">{release.changelog}</p>
        </section>
      )}

      <details className="text-xs text-slate-500 dark:text-slate-400">
        <summary className="cursor-pointer select-none">{t('download.checksum')}</summary>
        <p className="mt-2 font-mono break-all">{release.sha256}</p>
      </details>
    </div>
  );
}

/** Public page: anyone can get the latest APK, signed in or not. */
export function DownloadPage() {
  const t = useT();
  const signedIn = useAuth((s) => s.status === 'authenticated');
  const latest = useQuery({ queryKey: qk.androidLatest, queryFn: loadLatest, staleTime: 5 * 60_000 });

  return (
    <AuthLayout
      title={t('download.title')}
      appLink={false}
      footer={
        <Link to={signedIn ? '/' : '/login'} className={linkClass}>
          {signedIn ? t('download.backToApp') : t('auth.login')}
        </Link>
      }
    >
      {latest.isLoading ? (
        <PageSpinner />
      ) : latest.error ? (
        <ErrorState error={latest.error} onRetry={() => void latest.refetch()} />
      ) : latest.data ? (
        <ReleaseDetails release={latest.data} />
      ) : (
        <EmptyState icon="📦" title={t('download.noneTitle')} body={t('download.noneBody')} />
      )}
    </AuthLayout>
  );
}
