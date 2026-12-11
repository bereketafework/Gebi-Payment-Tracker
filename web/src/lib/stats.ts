import type { Direction, ShopStats, StatsByDay, StatsByProvider, StatsTotals, VerificationStatus } from './api/types';
import { addMoney, tryCents } from './money';

/** Row shape the backend returns today: one row per provider *and* direction. */
interface ProviderDirectionRow {
  provider: string;
  direction: Direction;
  amount: string;
  count: number;
}

type RawProviderRow = StatsByProvider | ProviderDirectionRow;

export interface RawShopStats {
  totals?: Partial<StatsTotals>;
  byProvider?: RawProviderRow[];
  byDay?: StatsByDay[];
  verification?: Partial<Record<VerificationStatus, number>>;
}

const money = (v: unknown): string => (typeof v === 'string' && tryCents(v) !== null ? v : '0.00');

/**
 * Contract §4.3 leaves the byProvider/byDay row shapes open ("[...]"). Accepts both the per-provider
 * form `{ provider, credit, debit, count }` and the backend's per-provider-and-direction form
 * `{ provider, direction, amount, count }`, merging the latter into one row per provider.
 */
export function normalizeStats(raw: RawShopStats | null | undefined): ShopStats {
  const byProvider = new Map<string, StatsByProvider>();
  for (const row of raw?.byProvider ?? []) {
    const cur = byProvider.get(row.provider) ?? { provider: row.provider, credit: '0.00', debit: '0.00', count: 0 };
    if ('direction' in row) {
      if (row.direction === 'CREDIT') cur.credit = addMoney(cur.credit, money(row.amount));
      else cur.debit = addMoney(cur.debit, money(row.amount));
    } else {
      cur.credit = addMoney(cur.credit, money(row.credit));
      cur.debit = addMoney(cur.debit, money(row.debit));
      if (row.providerName) cur.providerName = row.providerName;
    }
    cur.count += row.count ?? 0;
    byProvider.set(row.provider, cur);
  }
  return {
    totals: { credit: money(raw?.totals?.credit), debit: money(raw?.totals?.debit), count: raw?.totals?.count ?? 0 },
    byProvider: [...byProvider.values()],
    byDay: (raw?.byDay ?? []).map((d) => ({ date: d.date, credit: money(d.credit), debit: money(d.debit), count: d.count ?? 0 })),
    verification: raw?.verification ?? {},
  };
}
