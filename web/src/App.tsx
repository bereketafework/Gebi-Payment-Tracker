import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { AppShell } from './components/layout/AppShell';
import { RequireAdmin, RequireAuth, RequireShop } from './components/layout/Guards';
import { PageSpinner } from './components/ui/Spinner';
import { AccountsPage } from './pages/AccountsPage';
import { CreateShopPage } from './pages/CreateShopPage';
import { DashboardPage } from './pages/DashboardPage';
import { DevicesPage } from './pages/DevicesPage';
import { ExpectedPaymentsPage } from './pages/ExpectedPaymentsPage';
import { InvitationsPage } from './pages/InvitationsPage';
import { MembersPage } from './pages/MembersPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ProfilePage } from './pages/ProfilePage';
import { ShopSettingsPage } from './pages/ShopSettingsPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { VerifyPage } from './pages/VerifyPage';
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterPage } from './pages/auth/RegisterPage';

// Rarely used or heavy screens are split into their own chunks.
const CashierModePage = lazy(() => import('./pages/CashierModePage').then((m) => ({ default: m.CashierModePage })));
const StatsPage = lazy(() => import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })));
const AdminConfigPage = lazy(() => import('./pages/admin/AdminConfigPage').then((m) => ({ default: m.AdminConfigPage })));
const AdminRulesPage = lazy(() => import('./pages/admin/AdminRulesPage').then((m) => ({ default: m.AdminRulesPage })));
const AdminAppPage = lazy(() => import('./pages/admin/AdminAppPage').then((m) => ({ default: m.AdminAppPage })));
const DownloadPage = lazy(() => import('./pages/DownloadPage').then((m) => ({ default: m.DownloadPage })));

const suspense = (node: ReactNode) => <Suspense fallback={<PageSpinner />}>{node}</Suspense>;

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  // Public: the latest Android APK, for anyone (signed in or not).
  { path: '/download', element: suspense(<DownloadPage />) },
  {
    // Fullscreen counter display, outside the app shell.
    path: '/cashier',
    element: <RequireAuth>{suspense(<CashierModePage />)}</RequireAuth>,
  },
  {
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    children: [
      {
        element: <RequireShop />,
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'transactions', element: <TransactionsPage /> },
          { path: 'verify', element: <VerifyPage /> },
          { path: 'expected', element: <ExpectedPaymentsPage /> },
          { path: 'stats', element: suspense(<StatsPage />) },
          { path: 'members', element: <MembersPage /> },
          { path: 'accounts', element: <AccountsPage /> },
          { path: 'devices', element: <DevicesPage /> },
          { path: 'settings', element: <ShopSettingsPage /> },
        ],
      },
      { path: 'shops/new', element: <CreateShopPage /> },
      { path: 'invitations', element: <InvitationsPage /> },
      { path: 'profile', element: <ProfilePage /> },
      {
        path: 'admin',
        element: <RequireAdmin />,
        children: [
          { path: 'config', element: suspense(<AdminConfigPage />) },
          { path: 'rules', element: suspense(<AdminRulesPage />) },
          { path: 'app', element: suspense(<AdminAppPage />) },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
