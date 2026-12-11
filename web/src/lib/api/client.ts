import type { ApiErrorBody, Tokens } from './types';

export const APP_VERSION = '1.0.0';

/** Error thrown for every non-2xx response; mirrors the contract's error envelope. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: { field?: string; issue?: string }[];
  readonly requestId: string | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    details: { field?: string; issue?: string }[] = [],
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  /** Message for a given field from VALIDATION_FAILED details, if any. */
  fieldIssue(field: string): string | undefined {
    return this.details.find((d) => d.field === field)?.issue;
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

/** Human readable message for any thrown value. */
export function errorMessage(e: unknown): string {
  if (isApiError(e)) {
    if (e.code === 'RATE_LIMITED') return 'Too many requests. Please wait a moment and try again.';
    if (e.code === 'NETWORK') return 'Cannot reach the server. Check your connection.';
    return e.message || e.code;
  }
  if (e instanceof Error) return e.message;
  return 'Something went wrong';
}

export interface TokenStore {
  getAccessToken(): string | null;
  getRefreshToken(): string | null;
  setTokens(tokens: Tokens): void;
  clear(): void;
}

export type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, QueryValue>;
  /** Send without Authorization and never attempt a refresh. */
  anonymous?: boolean;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export interface ApiClientOptions {
  baseUrl: string;
  tokenStore: TokenStore;
  fetchImpl?: typeof fetch;
  /** Called once when the refresh token is rejected; the app should go to the login screen. */
  onAuthLost?: () => void;
  /** Called whenever tokens rotate (e.g. so the socket can reconnect with the new token). */
  onTokensRefreshed?: (tokens: Tokens) => void;
}

export interface ApiClient {
  request<T>(path: string, options?: RequestOptions): Promise<T>;
  get<T>(path: string, query?: Record<string, QueryValue>, signal?: AbortSignal): Promise<T>;
  post<T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  del<T = void>(path: string): Promise<T>;
  /** Single-flight refresh. Resolves true when a fresh access token is available. */
  refresh(): Promise<boolean>;
  /** Returns a valid access token, refreshing first if none is held in memory. */
  ensureAccessToken(): Promise<string | null>;
}

export function buildUrl(baseUrl: string, path: string, query?: Record<string, QueryValue>): string {
  const base = baseUrl.replace(/\/+$/, '');
  const p = path.startsWith('/') ? path : `/${path}`;
  let url = `${base}${p}`;
  if (query) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue;
      params.append(k, String(v));
    }
    const qs = params.toString();
    if (qs) url += (url.includes('?') ? '&' : '?') + qs;
  }
  return url;
}

async function toApiError(res: Response): Promise<ApiError> {
  let body: ApiErrorBody | undefined;
  try {
    body = (await res.json()) as ApiErrorBody;
  } catch {
    body = undefined;
  }
  const err = body?.error;
  return new ApiError(
    res.status,
    err?.code ?? (res.status === 401 ? 'UNAUTHENTICATED' : `HTTP_${res.status}`),
    err?.message ?? (res.statusText || `Request failed (${res.status})`),
    err?.details ?? [],
    body?.requestId,
  );
}

export function createApiClient(opts: ApiClientOptions): ApiClient {
  const fetchImpl: typeof fetch = opts.fetchImpl ?? ((...args) => globalThis.fetch(...args));
  const store = opts.tokenStore;
  let refreshInFlight: Promise<boolean> | null = null;

  function refresh(): Promise<boolean> {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
      const refreshToken = store.getRefreshToken();
      if (!refreshToken) return false;
      let res: Response;
      try {
        res = await fetchImpl(buildUrl(opts.baseUrl, '/auth/refresh'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Client': `web/${APP_VERSION}` },
          body: JSON.stringify({ refreshToken }),
        });
      } catch {
        // Network failure: keep tokens, the user may simply be offline.
        return false;
      }
      if (!res.ok) {
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          store.clear();
          opts.onAuthLost?.();
        }
        return false;
      }
      const body = (await res.json()) as { tokens: Tokens };
      store.setTokens(body.tokens);
      opts.onTokensRefreshed?.(body.tokens);
      return true;
    })().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  async function ensureAccessToken(): Promise<string | null> {
    const current = store.getAccessToken();
    if (current) return current;
    const ok = await refresh();
    return ok ? store.getAccessToken() : null;
  }

  async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const method = options.method ?? 'GET';
    const url = buildUrl(opts.baseUrl, path, options.query);

    const send = async (token: string | null): Promise<Response> => {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'X-Client': `web/${APP_VERSION}`,
      };
      if (options.body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
      if (token && !options.anonymous) headers.Authorization = `Bearer ${token}`;
      if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
      try {
        return await fetchImpl(url, {
          method,
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: options.signal,
        });
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') throw e;
        throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection.');
      }
    };

    let tokenUsed = options.anonymous ? null : store.getAccessToken();
    if (!options.anonymous && !tokenUsed && store.getRefreshToken()) {
      // Page reload: access token lives only in memory, so obtain one first.
      if (await refresh()) tokenUsed = store.getAccessToken();
    }
    let res = await send(tokenUsed);

    if (res.status === 401 && !options.anonymous) {
      const current = store.getAccessToken();
      let retryToken: string | null = null;
      if (current && current !== tokenUsed) {
        // Another request already rotated the tokens while this one was in flight.
        retryToken = current;
      } else if (await refresh()) {
        retryToken = store.getAccessToken();
      }
      if (retryToken) res = await send(retryToken);
    }

    if (!res.ok) throw await toApiError(res);
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  return {
    request,
    get: (path, query, signal) => request(path, { query, signal }),
    post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
    put: (path, body) => request(path, { method: 'PUT', body }),
    patch: (path, body) => request(path, { method: 'PATCH', body }),
    del: (path) => request(path, { method: 'DELETE' }),
    refresh,
    ensureAccessToken,
  };
}
