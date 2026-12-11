import { describe, expect, it, vi } from 'vitest';
import { ApiError, buildUrl, createApiClient, type TokenStore } from './client';
import type { Tokens } from './types';

class MemoryStore implements TokenStore {
  access: string | null;
  refresh: string | null;
  constructor(access: string | null, refresh: string | null) {
    this.access = access;
    this.refresh = refresh;
  }
  getAccessToken() {
    return this.access;
  }
  getRefreshToken() {
    return this.refresh;
  }
  setTokens(t: Tokens) {
    this.access = t.accessToken;
    this.refresh = t.refreshToken;
  }
  clear() {
    this.access = null;
    this.refresh = null;
  }
}

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** Fake server: protected routes accept only `validToken`; /auth/refresh rotates tokens. */
function fakeServer(opts: { validToken: string; refreshOk?: boolean; refreshDelayMs?: number }) {
  let valid = opts.validToken;
  let generation = 0;
  const calls: { url: string; auth: string | null }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, auth: headers.Authorization ?? null });
    if (url.endsWith('/auth/refresh')) {
      if (opts.refreshDelayMs) await new Promise((r) => setTimeout(r, opts.refreshDelayMs));
      if (opts.refreshOk === false) {
        return json(401, { error: { code: 'UNAUTHENTICATED', message: 'refresh token reused' } });
      }
      generation += 1;
      valid = `access-${generation}`;
      return json(200, { tokens: { accessToken: valid, refreshToken: `refresh-${generation}`, expiresIn: 900 } });
    }
    if (headers.Authorization !== `Bearer ${valid}`) {
      return json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' } });
    }
    if (url.includes('/empty')) return new Response(null, { status: 204 });
    if (url.includes('/bad')) {
      return json(400, {
        error: { code: 'VALIDATION_FAILED', message: 'amount must be positive', details: [{ field: 'amount', issue: 'min' }] },
        requestId: 'req-1',
      });
    }
    return json(200, { ok: true, url });
  });
  return { fetchImpl, calls, refreshCount: () => calls.filter((c) => c.url.endsWith('/auth/refresh')).length };
}

describe('buildUrl', () => {
  it('joins base, path and query, skipping empty values', () => {
    expect(buildUrl('/api/v1/', '/shops', { a: 1, b: undefined, c: '', d: 'x y' })).toBe('/api/v1/shops?a=1&d=x+y');
  });
});

describe('api client', () => {
  it('sends the bearer token', async () => {
    const server = fakeServer({ validToken: 'good' });
    const client = createApiClient({ baseUrl: '/api/v1', tokenStore: new MemoryStore('good', 'r'), fetchImpl: server.fetchImpl });
    await expect(client.get('/me')).resolves.toMatchObject({ ok: true });
    expect(server.calls[0].auth).toBe('Bearer good');
    expect(server.refreshCount()).toBe(0);
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    const server = fakeServer({ validToken: 'not-yet' });
    const store = new MemoryStore('expired', 'refresh-0');
    const onTokensRefreshed = vi.fn();
    const client = createApiClient({ baseUrl: '/api/v1', tokenStore: store, fetchImpl: server.fetchImpl, onTokensRefreshed });
    await expect(client.get('/me')).resolves.toMatchObject({ ok: true });
    expect(server.refreshCount()).toBe(1);
    expect(store.access).toBe('access-1');
    expect(store.refresh).toBe('refresh-1');
    expect(onTokensRefreshed).toHaveBeenCalledOnce();
  });

  it('performs a single-flight refresh for concurrent 401s', async () => {
    const server = fakeServer({ validToken: 'not-yet', refreshDelayMs: 20 });
    const client = createApiClient({
      baseUrl: '/api/v1',
      tokenStore: new MemoryStore('expired', 'refresh-0'),
      fetchImpl: server.fetchImpl,
    });
    const results = await Promise.all([client.get('/a'), client.get('/b'), client.get('/c'), client.get('/d')]);
    expect(results).toHaveLength(4);
    expect(server.refreshCount()).toBe(1);
  });

  it('obtains an access token first after a page reload (refresh token only)', async () => {
    const server = fakeServer({ validToken: 'x' });
    const store = new MemoryStore(null, 'refresh-0');
    const client = createApiClient({ baseUrl: '/api/v1', tokenStore: store, fetchImpl: server.fetchImpl });
    await client.get('/me');
    expect(server.calls[0].url).toContain('/auth/refresh');
    expect(server.calls[1].auth).toBe('Bearer access-1');
  });

  it('clears tokens and signals auth loss when the refresh token is rejected', async () => {
    const server = fakeServer({ validToken: 'never', refreshOk: false });
    const store = new MemoryStore('expired', 'stolen');
    const onAuthLost = vi.fn();
    const client = createApiClient({ baseUrl: '/api/v1', tokenStore: store, fetchImpl: server.fetchImpl, onAuthLost });
    await expect(client.get('/me')).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(store.access).toBeNull();
    expect(store.refresh).toBeNull();
    expect(onAuthLost).toHaveBeenCalledOnce();
  });

  it('keeps tokens when the refresh fails because of the network', async () => {
    const store = new MemoryStore('expired', 'refresh-0');
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/auth/refresh')) throw new TypeError('Failed to fetch');
      return json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' } });
    });
    const onAuthLost = vi.fn();
    const client = createApiClient({ baseUrl: '/api/v1', tokenStore: store, fetchImpl, onAuthLost });
    await expect(client.get('/me')).rejects.toBeInstanceOf(ApiError);
    expect(store.refresh).toBe('refresh-0');
    expect(onAuthLost).not.toHaveBeenCalled();
  });

  it('maps error envelopes to ApiError and handles 204', async () => {
    const server = fakeServer({ validToken: 'good' });
    const client = createApiClient({ baseUrl: '/api/v1', tokenStore: new MemoryStore('good', 'r'), fetchImpl: server.fetchImpl });
    await expect(client.post('/empty')).resolves.toBeUndefined();
    const err = await client.post('/bad', { amount: -1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const apiErr = err as ApiError;
    expect(apiErr.code).toBe('VALIDATION_FAILED');
    expect(apiErr.fieldIssue('amount')).toBe('min');
    expect(apiErr.requestId).toBe('req-1');
  });

  it('does not attach tokens to anonymous requests', async () => {
    const fetchImpl = vi.fn(async () => json(200, {}));
    const client = createApiClient({ baseUrl: '/api/v1', tokenStore: new MemoryStore('good', 'r'), fetchImpl });
    await client.post('/auth/login', { identifier: 'a', password: 'b' }, { anonymous: true, idempotencyKey: 'k1' });
    const init = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init[1].headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers['Idempotency-Key']).toBe('k1');
  });
});
