import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { useCurrentShop } from '../../hooks/useShops';
import { NoShopScreen } from '../../pages/CreateShopPage';
import { NotFoundPage } from '../../pages/NotFoundPage';
import { useAuth } from '../../stores/auth';
import { PageSpinner } from '../ui/Spinner';
import { ErrorState } from '../ui/States';

function FullPageSpinner() {
  return (
    <div className="grid min-h-dvh place-items-center bg-slate-50 dark:bg-slate-950">
      <PageSpinner />
    </div>
  );
}

/** Waits for the session bootstrap; anonymous users go to /login and come back afterwards. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status);
  const location = useLocation();
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}

/** Pages that operate on a shop: show the "create or join a shop" screen when the user has none. */
export function RequireShop() {
  const { shop, isLoading, error } = useCurrentShop();
  if (isLoading) return <PageSpinner />;
  if (error && !shop) return <ErrorState error={error} />;
  if (!shop) return <NoShopScreen />;
  return <Outlet />;
}

/** Admin routes are hidden from the nav for non-admins; deep links render 404 (the API also enforces it). */
export function RequireAdmin() {
  const isAdmin = useAuth((s) => s.user?.isAdmin ?? false);
  return isAdmin ? <Outlet /> : <NotFoundPage />;
}
