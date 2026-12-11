import { useQuery } from '@tanstack/react-query';
import { expectedApi, itemsOf } from '../lib/api/endpoints';
import type { ExpectedStatus } from '../lib/api/types';
import { qk } from '../lib/query-client';

export function useExpectedPayments(shopId: string | undefined, status?: ExpectedStatus, refetchMs?: number) {
  return useQuery({
    queryKey: [...qk.expected(shopId ?? 'none'), status ?? 'ALL'],
    queryFn: async () => itemsOf(await expectedApi.list(shopId as string, status)),
    enabled: Boolean(shopId),
    refetchInterval: refetchMs,
  });
}
