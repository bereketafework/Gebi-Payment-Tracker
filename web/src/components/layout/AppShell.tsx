import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useT, type MessageKey } from '../../i18n';
import { canManage, useCurrentShop } from '../../hooks/useShops';
import { invitationsApi } from '../../lib/api/endpoints';
import { qk } from '../../lib/query-client';
import { useAuth } from '../../stores/auth';
import { usePrefs } from '../../stores/prefs';
import { useRealtime } from '../../stores/realtime';
import { cn } from '../ui/cn';
import { Toaster } from './Toaster';

interface NavItem {
  to: string;
  key: MessageKey;
  icon: string;
  manageOnly?: boolean;
}

const mainNav: NavItem[] = [
  { to: '/', key: 'nav.dashboard', icon: '◉' },
  { to: '/transactions', key: 'nav.transactions', icon: '≡' },
  { to: '/verify', key: 'nav.verify', icon: '✓' },
  { to: '/expected', key: 'nav.expected', icon: '⏱' },
  { to: '/stats', key: 'nav.stats', icon: '▤' },
];

const shopNav: NavItem[] = [
  { to: '/members', key: 'nav.members', icon: '👥', manageOnly: true },
  { to: '/accounts', key: 'nav.accounts', icon: '🏦', manageOnly: true },
  { to: '/devices', key: 'nav.devices', icon: '📱', manageOnly: true },
  { to: '/settings', key: 'nav.settings', icon: '⚙', manageOnly: true },
];

const adminNav: NavItem[] = [
  { to: '/admin/config', key: 'nav.adminConfig', icon: '⚙' },
  { to: '/admin/rules', key: 'nav.adminRules', icon: '{}' },
  { to: '/admin/app', key: 'nav.adminApp', icon: '⬇' },
];

function ConnectionPill() {
  const t = useT();
  const status = useRealtime((s) => s.status);
  const tone =
    status === 'connected'
      ? 'bg-green-50 text-green-800 ring-green-600/25 dark:bg-green-500/10 dark:text-green-300'
      : status === 'connecting'
        ? 'bg-amber-50 text-amber-800 ring-amber-600/25 dark:bg-amber-500/10 dark:text-amber-300'
        : 'bg-slate-100 text-slate-700 ring-slate-500/25 dark:bg-slate-800 dark:text-slate-300';
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', tone)} role="status" aria-live="polite">
      <span
        aria-hidden="true"
        className={cn(
          'size-2 rounded-full',
          status === 'connected' ? 'bg-green-500' : status === 'connecting' ? 'animate-pulse bg-amber-500' : 'bg-slate-400',
        )}
      />
      {status === 'connected' ? t('common.connected') : status === 'connecting' ? 'Connecting…' : t('common.disconnected')}
    </span>
  );
}

function ShopSelector() {
  const t = useT();
  const navigate = useNavigate();
  const { shop, shops } = useCurrentShop();
  const selectShop = usePrefs((s) => s.selectShop);
  if (shops.length === 0) return null;
  return (
    <label className="flex min-w-0 items-center gap-2">
      <span className="sr-only">{t('nav.shop')}</span>
      <select
        value={shop?.id ?? ''}
        onChange={(e) => {
          if (e.target.value === '__new') navigate('/shops/new');
          else selectShop(e.target.value);
        }}
        className="max-w-[12rem] truncate rounded-lg border-0 bg-slate-100 py-1.5 pr-8 pl-3 text-sm font-medium text-slate-900 ring-1 ring-slate-200 ring-inset focus:ring-2 focus:ring-teal-600 sm:max-w-xs dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-700"
      >
        {shops.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} · {s.myRole.toLowerCase()}
          </option>
        ))}
        <option value="__new">+ {t('nav.createShop')}</option>
      </select>
    </label>
  );
}

function DeviceAlertBanner() {
  const { shop } = useCurrentShop();
  const alerts = useRealtime((s) => s.alerts);
  const dismiss = useRealtime((s) => s.dismissAlert);
  const navigate = useNavigate();
  const relevant = alerts.filter((a) => !shop || a.shopId === shop.id);
  if (relevant.length === 0) return null;
  const a = relevant[0];
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 bg-red-600 px-4 py-2 text-sm text-white">
      <span aria-hidden="true">⚠</span>
      <span className="flex-1">
        {a.type === 'CAPTURE_SILENT'
          ? 'The capture phone has stopped reporting. New payments may not be detected — check the owner phone (battery, internet, app running).'
          : 'The capture phone lost a required permission (SMS or notifications). Open the Gebi app on that phone.'}
      </span>
      <button type="button" className="rounded px-2 py-1 font-medium underline" onClick={() => navigate('/devices')}>
        View devices
      </button>
      <button type="button" className="rounded px-2 py-1" aria-label="Dismiss alert" onClick={() => dismiss(a.id)}>
        ✕
      </button>
    </div>
  );
}

function NavSection({ title, items, onNavigate }: { title?: string; items: NavItem[]; onNavigate: () => void }) {
  const t = useT();
  if (items.length === 0) return null;
  return (
    <div className="space-y-1">
      {title && <p className="px-3 pt-4 pb-1 text-xs font-semibold tracking-wide text-slate-400 uppercase">{title}</p>}
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === '/'}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
              isActive
                ? 'bg-teal-50 text-teal-800 dark:bg-teal-500/15 dark:text-teal-200'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
            )
          }
        >
          <span aria-hidden="true" className="w-5 text-center">
            {item.icon}
          </span>
          {t(item.key)}
        </NavLink>
      ))}
    </div>
  );
}

export function AppShell() {
  const t = useT();
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const { shop } = useCurrentShop();
  const [menuOpen, setMenuOpen] = useState(false);
  const manage = canManage(shop?.myRole);

  const invitations = useQuery({ queryKey: qk.invitations, queryFn: invitationsApi.mine, staleTime: 60_000 });
  const inviteCount = invitations.data?.length ?? 0;

  const nav = (
    <nav className="flex h-full flex-col gap-1 overflow-y-auto p-3" aria-label="Main">
      <NavSection items={mainNav} onNavigate={() => setMenuOpen(false)} />
      <NavLink
        to="/cashier"
        className="mt-1 flex items-center gap-3 rounded-lg bg-teal-700 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-800 dark:bg-teal-600"
      >
        <span aria-hidden="true" className="w-5 text-center">
          ▣
        </span>
        {t('nav.cashier')}
      </NavLink>
      <NavSection title={t('nav.shop')} items={shopNav.filter((i) => !i.manageOnly || manage)} onNavigate={() => setMenuOpen(false)} />
      {user?.isAdmin && <NavSection title={t('nav.admin')} items={adminNav} onNavigate={() => setMenuOpen(false)} />}
      <div className="mt-auto space-y-1 border-t border-slate-200 pt-3 dark:border-slate-800">
        <NavLink
          to="/download"
          className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <span aria-hidden="true" className="w-5 text-center">
            ⬇
          </span>
          {t('nav.downloadApp')}
        </NavLink>
        <NavLink
          to="/invitations"
          className="flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <span>{t('nav.invitations')}</span>
          {inviteCount > 0 && (
            <span className="rounded-full bg-teal-600 px-2 py-0.5 text-xs font-semibold text-white">{inviteCount}</span>
          )}
        </NavLink>
        <NavLink
          to="/profile"
          className="block rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {t('nav.profile')}
          <span className="block truncate text-xs font-normal text-slate-500">{user?.fullName}</span>
        </NavLink>
        <button
          type="button"
          onClick={() => void logout()}
          className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {t('nav.logout')}
        </button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Skip to content
      </a>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-slate-200 bg-white lg:block dark:border-slate-800 dark:bg-slate-900">
        <div className="flex h-14 items-center gap-2 border-b border-slate-200 px-5 dark:border-slate-800">
          <img src="/icons/icon.svg" alt="" className="size-7" />
          <span className="text-lg font-semibold tracking-tight">{t('app.name')}</span>
        </div>
        <div className="h-[calc(100%-3.5rem)]">{nav}</div>
      </aside>

      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="absolute inset-0 bg-slate-950/50" aria-label="Close menu" onClick={() => setMenuOpen(false)} />
          <div
            className="absolute inset-y-0 left-0 w-72 bg-white shadow-xl dark:bg-slate-900"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('a,button')) setMenuOpen(false);
            }}
          >
            {nav}
          </div>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6 dark:border-slate-800 dark:bg-slate-900/90">
          <button
            type="button"
            className="-ml-1 rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
            aria-label="Open menu"
            onClick={() => setMenuOpen(true)}
          >
            <svg viewBox="0 0 20 20" className="size-5" aria-hidden="true">
              <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
          <ShopSelector />
          <div className="ml-auto flex items-center gap-2">
            <ConnectionPill />
          </div>
        </header>
        <DeviceAlertBanner />
        <main id="main" className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
          <Outlet />
        </main>
      </div>
      <Toaster />
    </div>
  );
}
