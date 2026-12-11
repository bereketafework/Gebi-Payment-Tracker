import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (...args: unknown[]) => void;

const h = vi.hoisted(() => {
  class FakeSocket {
    connected = false;
    auth: ((cb: (data: unknown) => void) => void) | undefined;
    private handlers = new Map<string, Handler[]>();
    connect = vi.fn(() => this);
    disconnect = vi.fn(() => {
      this.connected = false;
      return this;
    });
    emit = vi.fn();
    removeAllListeners = vi.fn();
    io = { on: vi.fn() };
    on(event: string, fn: Handler) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
      return this;
    }
    fire(event: string, ...args: unknown[]) {
      for (const fn of this.handlers.get(event) ?? []) fn(...args);
    }
  }

  let access: string | null = null;
  let refreshToken: string | null = null;
  const listeners = new Set<(a: string | null) => void>();
  const tokenStore = {
    getAccessToken: () => access,
    getRefreshToken: () => refreshToken,
    setTokens: (t: { accessToken: string; refreshToken: string }) => {
      access = t.accessToken;
      refreshToken = t.refreshToken;
      listeners.forEach((l) => l(access));
    },
    clear: () => {
      access = null;
      refreshToken = null;
      listeners.forEach((l) => l(null));
    },
    subscribe: (l: (a: string | null) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  const api = {
    ensureAccessToken: vi.fn(async () => access),
    refresh: vi.fn<() => Promise<boolean>>(),
    get: vi.fn(async () => ({ items: [], nextCursor: null })),
    post: vi.fn(async () => undefined),
  };
  const sockets: FakeSocket[] = [];
  return { FakeSocket, tokenStore, api, sockets };
});

vi.mock('socket.io-client', () => ({
  io: vi.fn((_url: string, opts: { auth: (cb: (d: unknown) => void) => void }) => {
    const s = new h.FakeSocket();
    s.auth = opts.auth;
    h.sockets.push(s);
    return s;
  }),
}));
vi.mock('../lib/api', () => ({ api: h.api, tokenStore: h.tokenStore }));
vi.mock('../lib/notify', () => ({ playChime: vi.fn(), showSystemNotification: vi.fn() }));

const { realtime } = await import('./manager');

function rotateTo(token: string): Promise<boolean> {
  h.tokenStore.setTokens({ accessToken: token, refreshToken: `r-${token}` });
  return Promise.resolve(true);
}

describe('realtime manager reconnect (contract §5)', () => {
  beforeEach(() => {
    h.sockets.length = 0;
    h.tokenStore.setTokens({ accessToken: 'a1', refreshToken: 'r1' });
    h.api.refresh.mockReset();
  });
  afterEach(() => {
    realtime.stop();
    vi.useRealTimers();
  });

  it('sends the latest access token on every handshake', async () => {
    await realtime.start();
    const s = h.sockets[0];
    const read = () => new Promise((resolve) => s.auth!(resolve));
    await expect(read()).resolves.toEqual({ token: 'a1' });
    h.tokenStore.setTokens({ accessToken: 'a2', refreshToken: 'r2' });
    await expect(read()).resolves.toEqual({ token: 'a2' });
  });

  it('refreshes and reconnects manually after a rejected handshake', async () => {
    h.api.refresh.mockImplementation(() => rotateTo('a2'));
    await realtime.start();
    const s = h.sockets[0];
    s.fire('connect_error', Object.assign(new Error('UNAUTHENTICATED'), { data: { code: 'UNAUTHENTICATED' } }));
    await vi.waitFor(() => expect(s.connect).toHaveBeenCalled());
    expect(h.api.refresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes once and reconnects after the server drops an expired socket', async () => {
    h.api.refresh.mockImplementation(() => rotateTo('a3'));
    await realtime.start();
    const s = h.sockets[0];
    s.connected = true;
    s.fire('error', { code: 'UNAUTHENTICATED' });
    s.connected = false;
    s.fire('disconnect', 'io server disconnect');
    await vi.waitFor(() => expect(s.connect).toHaveBeenCalled());
    expect(h.api.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not refresh on ordinary transport drops (Socket.IO reconnects by itself)', async () => {
    await realtime.start();
    const s = h.sockets[0];
    s.fire('disconnect', 'transport close');
    s.fire('connect_error', new Error('websocket error'));
    expect(h.api.refresh).not.toHaveBeenCalled();
  });

  it('retries the refresh with backoff while the network is down', async () => {
    vi.useFakeTimers();
    h.api.refresh.mockResolvedValueOnce(false).mockImplementationOnce(() => rotateTo('a4'));
    await realtime.start();
    const s = h.sockets[0];
    s.fire('disconnect', 'io server disconnect');
    await vi.advanceTimersByTimeAsync(0);
    expect(h.api.refresh).toHaveBeenCalledTimes(1);
    expect(s.connect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.api.refresh).toHaveBeenCalledTimes(2);
    expect(s.connect).toHaveBeenCalled();
  });

  it('does not reconnect when stopped (logout) while a refresh is in flight', async () => {
    let resolve!: (ok: boolean) => void;
    h.api.refresh.mockImplementation(() => new Promise<boolean>((r) => (resolve = r)));
    await realtime.start();
    const s = h.sockets[0];
    s.fire('connect_error', new Error('UNAUTHENTICATED'));
    realtime.stop();
    resolve(true);
    await Promise.resolve();
    expect(s.connect).not.toHaveBeenCalled();
  });
});
