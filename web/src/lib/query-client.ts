import { QueryClient } from '@tanstack/react-query';
import { isApiError } from './api/client';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (failureCount, error) => {
        if (isApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429) return false;
        return failureCount < 3;
      },
    },
    mutations: { retry: false },
  },
});

/** Central query keys so realtime handlers can update the right caches. */
export const qk = {
  me: ['me'] as const,
  shops: ['shops'] as const,
  shop: (id: string) => ['shops', id] as const,
  members: (shopId: string) => ['shops', shopId, 'members'] as const,
  accounts: (shopId: string) => ['shops', shopId, 'accounts'] as const,
  devices: (shopId: string) => ['shops', shopId, 'devices'] as const,
  stats: (shopId: string, from?: string, to?: string) => ['shops', shopId, 'stats', from ?? '', to ?? ''] as const,
  statsAll: (shopId: string) => ['shops', shopId, 'stats'] as const,
  transactions: (shopId: string) => ['shops', shopId, 'transactions'] as const,
  transactionList: (shopId: string, filters: object) => ['shops', shopId, 'transactions', 'list', filters] as const,
  transaction: (shopId: string, id: string) => ['shops', shopId, 'transactions', 'detail', id] as const,
  expected: (shopId: string) => ['shops', shopId, 'expected'] as const,
  verifications: (shopId: string) => ['shops', shopId, 'verifications'] as const,
  invitations: ['invitations'] as const,
  providers: ['verification', 'providers'] as const,
  adminConfig: ['admin', 'config'] as const,
  adminRules: ['admin', 'rules'] as const,
  adminUnknown: ['admin', 'rules', 'unknown'] as const,
  androidReleases: ['admin', 'app', 'android'] as const,
  androidLatest: ['app', 'android', 'latest'] as const,
};
