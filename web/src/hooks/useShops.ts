import { useQuery } from '@tanstack/react-query';
import { shopsApi } from '../lib/api/endpoints';
import type { Role, Shop } from '../lib/api/types';
import { qk } from '../lib/query-client';
import { usePrefs } from '../stores/prefs';

export function useShops() {
  return useQuery({ queryKey: qk.shops, queryFn: shopsApi.list, staleTime: 60_000 });
}

/** The shop selected in the header (falls back to the first shop the user belongs to). */
export function useCurrentShop(): { shop: Shop | null; shops: Shop[]; isLoading: boolean; error: unknown } {
  const { data, isLoading, error } = useShops();
  const selected = usePrefs((s) => s.selectedShopId);
  const shops = data ?? [];
  const shop = shops.find((s) => s.id === selected) ?? shops[0] ?? null;
  return { shop, shops, isLoading, error };
}

export function canManage(role: Role | undefined | null): boolean {
  return role === 'OWNER' || role === 'MANAGER';
}

export function isOwner(role: Role | undefined | null): boolean {
  return role === 'OWNER';
}
