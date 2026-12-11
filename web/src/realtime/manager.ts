import { io, type Socket } from 'socket.io-client';
import { api, tokenStore } from '../lib/api';
import { transactionsApi } from '../lib/api/endpoints';
import type { InfiniteData } from '@tanstack/react-query';
import type { ExpectedPayment, Member, Page, Shop, TransactionView } from '../lib/api/types';
import { qk, queryClient } from '../lib/query-client';
import { formatMoney } from '../lib/money';
import { playChime, showSystemNotification } from '../lib/notify';
import { useRealtime } from '../stores/realtime';
import { toast } from '../stores/toast';

export type InfiniteTx = InfiniteData<Page<TransactionView>, string | null>;

export const SOCKET_BASE_URL: string = import.meta.env.VITE_SOCKET_URL || '';
const SOCKET_PATH = '/socket.io';
const NAMESPACE = '/rt';
const SEEN_FLUSH_MS = 1500;
const BACKFILL_MAX_PAGES = 5;

interface ServerToClient {
  'transaction.new': (p: { deliveryId: string; transaction: TransactionView }) => void;
  'transaction.updated': (p: { transaction: TransactionView }) => void;
  'expected.matched': (p: { expectedPayment: ExpectedPayment; transaction: TransactionView }) => void;
  'member.invited': (p: { member: Member; shop: Shop }) => void;
  'device.alert': (p: { shopId: string; deviceId: string; type: string; detail: unknown }) => void;
  'rules.updated': (p: { version: number }) => void;
  error: (p: { code?: string; message?: string }) => void;
}

interface ClientToServer {
  ack: (p: { deliveryId: string; state: 'DELIVERED' | 'SEEN' }, cb: (r: { ok: boolean }) => void) => void;
  sync: (p: { cursor: string | null }, cb: (r: { items: TransactionView[]; nextCursor: string | null }) => void) => void;
  ping: (p: Record<string, never>, cb: (r: { serverTime: string }) => void) => void;
}

/** Patches a transaction inside every cached infinite list / detail query of its shop. */
export function patchTransactionCaches(tx: TransactionView): void {
  queryClient.setQueriesData<InfiniteTx>({ queryKey: [...qk.transactions(tx.shopId), 'list'] }, (data) => {
    if (!data) return data;
    let changed = false;
    const pages = data.pages.map((page) => ({
      ...page,
      items: page.items.map((item) => {
        if (item.id !== tx.id) return item;
        changed = true;
        return { ...item, ...tx };
      }),
    }));
    return changed ? { ...data, pages } : data;
  });
  queryClient.setQueryData<TransactionView>(qk.transaction(tx.shopId, tx.id), (old) => (old ? { ...old, ...tx } : old));
}

let invalidateTimer: ReturnType<typeof setTimeout> | null = null;
const shopsToInvalidate = new Set<string>();

/** Debounced refetch of lists + stats after new transactions arrive (bursts collapse into one refetch). */
function scheduleListInvalidation(shopId: string): void {
  shopsToInvalidate.add(shopId);
  if (invalidateTimer) return;
  invalidateTimer = setTimeout(() => {
    invalidateTimer = null;
    for (const id of shopsToInvalidate) {
      void queryClient.invalidateQueries({ queryKey: [...qk.transactions(id), 'list'] });
      void queryClient.invalidateQueries({ queryKey: qk.statsAll(id) });
    }
    shopsToInvalidate.clear();
  }, 800);
}

function notifyNewTransaction(tx: TransactionView): void {
  const spoof = tx.flags.includes('SPOOF_SUSPECT');
  const title = spoof
    ? `⚠ Possible fake SMS · ${formatMoney(tx.amount, { currency: tx.currency })}`
    : `${formatMoney(tx.amount, { direction: tx.direction, currency: tx.currency })} · ${tx.providerName}`;
  const body = tx.summary || `${tx.shopName}`;
  void showSystemNotification(title, body, tx.id, `/transactions?tx=${encodeURIComponent(tx.id)}`).then((shown) => {
    if (!shown) {
      if (spoof) toast.danger(title, body);
      else if (tx.direction === 'CREDIT') toast.success(title, body);
      else toast.info(title, body);
    }
  });
  playChime(spoof ? 'alert' : 'payment');
}

class RealtimeManager {
  private socket: Socket<ServerToClient, ClientToServer> | null = null;
  private unsubscribeTokens: (() => void) | null = null;
  private currentToken: string | null = null;
  private pendingSeen = new Set<string>();
  private seenTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshingAuth = false;
  private reauthAttempts = 0;
  private reauthTimer: ReturnType<typeof setTimeout> | null = null;

  /** Transactions this user still needs to acknowledge as SEEN (received live or via backfill). */
  private unseen = new Set<string>();

  async start(): Promise<void> {
    if (this.socket) return;
    const token = await api.ensureAccessToken();
    if (!token) return;
    this.currentToken = token;

    const socket: Socket<ServerToClient, ClientToServer> = io(`${SOCKET_BASE_URL}${NAMESPACE}`, {
      path: SOCKET_PATH,
      transports: ['websocket'],
      // Function form: every (re)connect handshake reads the latest access token.
      auth: (cb) => cb({ token: tokenStore.getAccessToken() }),
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
    });
    this.socket = socket;
    useRealtime.getState().setStatus('connecting');

    socket.on('connect', () => {
      useRealtime.getState().setStatus('connected');
      void this.backfill();
    });
    socket.on('disconnect', (reason) => {
      useRealtime.getState().setStatus('disconnected');
      // Contract §5: the server disconnects a socket whose access token expired (after an `error`
      // UNAUTHENTICATED). Socket.IO never auto-reconnects after a server-side disconnect.
      if (reason === 'io server disconnect') void this.reauthenticate();
    });
    socket.io.on('reconnect_attempt', () => useRealtime.getState().setStatus('connecting'));
    socket.on('connect_error', (err) => {
      useRealtime.getState().setStatus('disconnected');
      const data = (err as Error & { data?: { code?: string } }).data;
      if (err.message === 'UNAUTHENTICATED' || data?.code === 'UNAUTHENTICATED') void this.reauthenticate();
    });
    socket.on('error', (p) => {
      if (p?.code === 'UNAUTHENTICATED') void this.reauthenticate();
    });

    socket.on('transaction.new', ({ deliveryId, transaction }) => this.onNewTransaction(deliveryId, transaction));
    socket.on('transaction.updated', ({ transaction }) => {
      useRealtime.getState().upsert([transaction]);
      patchTransactionCaches(transaction);
      if (transaction.flags.includes('SPOOF_SUSPECT') || transaction.verification.status === 'MISMATCH') {
        toast.warning(
          `Verification: ${transaction.verification.status.replace('_', ' ').toLowerCase()}`,
          transaction.summary,
        );
      }
    });
    socket.on('expected.matched', ({ expectedPayment, transaction }) => {
      useRealtime.getState().upsert([transaction]);
      useRealtime.getState().setLastMatch({ expectedPayment, transaction, at: Date.now() });
      void queryClient.invalidateQueries({ queryKey: qk.expected(expectedPayment.shopId) });
      playChime('success');
      void showSystemNotification(
        `PAID ${formatMoney(transaction.amount, { currency: transaction.currency })}`,
        expectedPayment.note ?? transaction.summary,
        `expected-${expectedPayment.id}`,
        '/expected',
      );
    });
    socket.on('member.invited', ({ shop }) => {
      void queryClient.invalidateQueries({ queryKey: qk.invitations });
      toast.info('New invitation', `You were invited to ${shop.name}`);
    });
    socket.on('device.alert', (p) => {
      useRealtime.getState().addAlert({
        id: `${p.deviceId}:${p.type}:${Date.now()}`,
        shopId: p.shopId,
        deviceId: p.deviceId,
        type: p.type,
        detail: p.detail,
        at: new Date().toISOString(),
      });
      void queryClient.invalidateQueries({ queryKey: qk.devices(p.shopId) });
      playChime('alert');
      toast.danger(
        p.type === 'CAPTURE_SILENT' ? 'Capture phone is silent' : 'Capture phone lost a permission',
        'Payments may not be detected. Check the owner phone.',
      );
    });
    socket.on('rules.updated', () => {
      void queryClient.invalidateQueries({ queryKey: qk.adminRules });
    });

    // Reconnect with the new token whenever tokens rotate; disconnect on logout.
    this.unsubscribeTokens = tokenStore.subscribe((access) => {
      if (!access) {
        this.stop();
        return;
      }
      if (access !== this.currentToken) {
        this.currentToken = access;
        if (this.socket) {
          this.socket.disconnect();
          this.socket.connect();
        }
      }
    });

    document.addEventListener('visibilitychange', this.onVisibility);
  }

  stop(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.reauthTimer) clearTimeout(this.reauthTimer);
    this.reauthTimer = null;
    this.reauthAttempts = 0;
    this.unsubscribeTokens?.();
    this.unsubscribeTokens = null;
    this.flushSeen();
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = null;
    this.currentToken = null;
    useRealtime.getState().reset();
  }

  /** Called by list rows when a transaction becomes visible on screen. */
  markSeen(transactionId: string): void {
    if (!this.unseen.has(transactionId)) return;
    if (document.visibilityState !== 'visible') return;
    this.unseen.delete(transactionId);
    this.pendingSeen.add(transactionId);
    if (!this.seenTimer) this.seenTimer = setTimeout(() => this.flushSeen(), SEEN_FLUSH_MS);
  }

  isUnseen(transactionId: string): boolean {
    return this.unseen.has(transactionId);
  }

  private onVisibility = () => {
    // Rows that were rendered while the tab was hidden re-check visibility via their observers.
    if (document.visibilityState === 'visible') window.dispatchEvent(new Event('gebi:recheck-seen'));
  };

  private onNewTransaction(deliveryId: string, tx: TransactionView): void {
    // DELIVERED immediately, so the server cancels SMS/email escalation.
    this.socket?.emit('ack', { deliveryId, state: 'DELIVERED' }, () => {});
    const { inserted } = useRealtime.getState().upsert([tx]);
    this.unseen.add(tx.id);
    queryClient.setQueryData(qk.transaction(tx.shopId, tx.id), tx);
    scheduleListInvalidation(tx.shopId);
    if (inserted.length > 0) notifyNewTransaction(tx);
    window.dispatchEvent(new Event('gebi:recheck-seen'));
  }

  private flushSeen(): void {
    if (this.seenTimer) {
      clearTimeout(this.seenTimer);
      this.seenTimer = null;
    }
    if (this.pendingSeen.size === 0) return;
    const ids = [...this.pendingSeen];
    this.pendingSeen.clear();
    transactionsApi
      .ack(ids.map((transactionId) => ({ transactionId, state: 'SEEN' as const, channel: 'REALTIME' as const })))
      .catch(() => {
        // Retry on the next flush; acks are idempotent server-side.
        for (const id of ids) this.unseen.add(id);
      });
  }

  /** After (re)connecting, pull anything missed while offline (newest first until a known item). */
  private async backfill(): Promise<void> {
    const known = new Set(useRealtime.getState().feed.map((t) => t.id));
    const hadFeed = known.size > 0;
    let cursor: string | null = null;
    const collected: TransactionView[] = [];
    try {
      for (let page = 0; page < BACKFILL_MAX_PAGES; page += 1) {
        const res = await transactionsApi.feed(cursor, 50);
        let reachedKnown = false;
        for (const item of res.items) {
          if (known.has(item.id)) reachedKnown = true;
          collected.push(item);
        }
        if (reachedKnown || !res.nextCursor || !hadFeed) break;
        cursor = res.nextCursor;
      }
    } catch {
      return;
    }
    const { inserted } = useRealtime.getState().upsert(collected);
    if (hadFeed) {
      // Items that arrived while we were disconnected still need a SEEN ack.
      for (const id of inserted) this.unseen.add(id);
      const shops = new Set(collected.filter((t) => inserted.includes(t.id)).map((t) => t.shopId));
      for (const shopId of shops) scheduleListInvalidation(shopId);
      if (inserted.length > 0) {
        playChime('payment');
        toast.info(`${inserted.length} payment${inserted.length > 1 ? 's' : ''} arrived while offline`);
      }
    }
    window.dispatchEvent(new Event('gebi:recheck-seen'));
  }

  /**
   * Refreshes the access token and reconnects manually (contract §5): used after a rejected handshake
   * (`connect_error` UNAUTHENTICATED) and after the server drops a socket whose token expired. The
   * socket's `auth` callback reads the new token on the next handshake. A refresh that fails because
   * the network is down is retried with backoff; a rejected refresh token ends the session (onAuthLost).
   */
  private async reauthenticate(): Promise<void> {
    if (this.refreshingAuth || !this.socket) return;
    this.refreshingAuth = true;
    if (this.reauthTimer) clearTimeout(this.reauthTimer);
    this.reauthTimer = null;
    try {
      const ok = await api.refresh();
      const socket = this.socket;
      if (!socket) return; // stopped meanwhile (logout / session lost)
      if (ok) {
        this.reauthAttempts = 0;
        // The token listener may already have restarted the connection; connect() is a no-op then.
        if (!socket.connected) socket.connect();
      } else if (tokenStore.getRefreshToken()) {
        const delay = Math.min(30_000, 2_000 * 2 ** this.reauthAttempts++);
        this.reauthTimer = setTimeout(() => void this.reauthenticate(), delay);
      }
    } finally {
      this.refreshingAuth = false;
    }
  }
}

export const realtime = new RealtimeManager();
