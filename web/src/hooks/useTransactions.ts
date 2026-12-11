import { useInfiniteQuery } from '@tanstack/react-query';
import { transactionsApi } from '../lib/api/endpoints';
import type { TransactionFilters } from '../lib/api/types';
import { qk } from '../lib/query-client';

/** Cursor-paginated transaction list for a shop (contract §4.4). */
export function useTransactionList(shopId: string | undefined, filters: TransactionFilters, pageSize = 50) {
  return useInfiniteQuery({
    queryKey: qk.transactionList(shopId ?? 'none', filters),
    queryFn: ({ pageParam, signal }) => transactionsApi.list(shopId as string, filters, pageParam, pageSize, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: Boolean(shopId),
    placeholderData: (prev) => prev,
  });
}
