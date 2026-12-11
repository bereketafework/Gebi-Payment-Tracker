import { create } from 'zustand';
import type { ExpectedPayment, TransactionView } from '../lib/api/types';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export interface DeviceAlert {
  id: string;
  shopId: string;
  deviceId: string;
  type: 'CAPTURE_SILENT' | 'PERMISSION_LOST' | string;
  detail: unknown;
  at: string;
}

export interface ExpectedMatch {
  expectedPayment: ExpectedPayment;
  transaction: TransactionView;
  at: number;
}

const FEED_LIMIT = 300;

interface RealtimeState {
  status: ConnectionStatus;
  lastConnectedAt: number | null;
  /** Most recent transactions seen live or via backfill, newest first, across all shops. */
  feed: TransactionView[];
  alerts: DeviceAlert[];
  lastMatch: ExpectedMatch | null;
  setStatus: (status: ConnectionStatus) => void;
  upsert: (items: TransactionView[]) => { inserted: string[] };
  addAlert: (alert: DeviceAlert) => void;
  dismissAlert: (id: string) => void;
  setLastMatch: (match: ExpectedMatch | null) => void;
  reset: () => void;
}

function byReceivedDesc(a: TransactionView, b: TransactionView): number {
  return b.receivedAt.localeCompare(a.receivedAt) || b.id.localeCompare(a.id);
}

export const useRealtime = create<RealtimeState>()((set, get) => ({
  status: 'disconnected',
  lastConnectedAt: null,
  feed: [],
  alerts: [],
  lastMatch: null,

  setStatus: (status) =>
    set(status === 'connected' ? { status, lastConnectedAt: Date.now() } : { status }),

  upsert: (items) => {
    if (items.length === 0) return { inserted: [] };
    const map = new Map(get().feed.map((t) => [t.id, t]));
    const inserted: string[] = [];
    for (const item of items) {
      if (!map.has(item.id)) inserted.push(item.id);
      map.set(item.id, item);
    }
    const feed = [...map.values()].sort(byReceivedDesc).slice(0, FEED_LIMIT);
    set({ feed });
    return { inserted };
  },

  addAlert: (alert) =>
    set((s) => ({
      alerts: [alert, ...s.alerts.filter((a) => !(a.deviceId === alert.deviceId && a.type === alert.type))].slice(0, 20),
    })),

  dismissAlert: (id) => set((s) => ({ alerts: s.alerts.filter((a) => a.id !== id) })),

  setLastMatch: (lastMatch) => set({ lastMatch }),

  reset: () => set({ status: 'disconnected', feed: [], alerts: [], lastMatch: null }),
}));

/** Feed items for a single shop. */
export function selectShopFeed(shopId: string | null) {
  return (s: RealtimeState) => (shopId ? s.feed.filter((t) => t.shopId === shopId) : s.feed);
}
