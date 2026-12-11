import { Link } from 'react-router';
import { useT } from '../i18n';

export function NotFoundPage() {
  const t = useT();
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center">
      <p className="text-5xl font-semibold text-slate-300 dark:text-slate-700">404</p>
      <p className="text-lg font-medium">{t('error.notFound')}</p>
      <Link to="/" className="text-sm font-medium text-teal-700 hover:underline dark:text-teal-400">
        ← {t('nav.dashboard')}
      </Link>
    </div>
  );
}
