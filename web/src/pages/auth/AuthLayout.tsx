import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useT } from '../../i18n';
import { usePrefs } from '../../stores/prefs';

export function AuthLayout({
  title,
  children,
  footer,
  appLink = true,
}: {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  /** Show the "Get the Android app" link under the card (off on the download page itself). */
  appLink?: boolean;
}) {
  const t = useT();
  const locale = usePrefs((s) => s.locale);
  const setLocale = usePrefs((s) => s.setLocale);
  return (
    <div className="flex min-h-dvh flex-col bg-gradient-to-b from-teal-50 to-slate-50 dark:from-slate-900 dark:to-slate-950">
      <div className="flex justify-end p-4">
        <button
          type="button"
          onClick={() => setLocale(locale === 'en' ? 'am' : 'en')}
          className="rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {locale === 'en' ? 'አማርኛ' : 'English'}
        </button>
      </div>
      <div className="flex flex-1 items-start justify-center px-4 pt-4 pb-16 sm:pt-12">
        <div className="w-full max-w-md">
          <div className="mb-6 flex flex-col items-center text-center">
            <img src="/icons/icon.svg" alt="" className="size-14" />
            <h1 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">{t('app.name')}</h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{t('app.tagline')}</p>
          </div>
          <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-900/5 sm:p-8 dark:bg-slate-900 dark:ring-white/10">
            <h2 className="mb-5 text-lg font-semibold text-slate-900 dark:text-slate-50">{title}</h2>
            {children}
          </div>
          <p className="mt-5 text-center text-sm text-slate-600 dark:text-slate-400">{footer}</p>
          {appLink && (
            <p className="mt-3 text-center text-sm">
              <Link to="/download" className="inline-flex items-center gap-1.5 font-medium text-teal-700 hover:underline dark:text-teal-400">
                <span aria-hidden="true">⬇</span>
                {t('nav.downloadApp')}
              </Link>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
