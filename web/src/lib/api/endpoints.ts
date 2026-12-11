import { normalizeStats, type RawShopStats } from '../stats';
import { api } from './index';
import type {
  AndroidRelease,
  AuthResponse,
  CaptureRecipient,
  CurrentRuleBundle,
  Channel,
  DeepPartial,
  Device,
  ExpectedPayment,
  ExpectedPaymentInput,
  ExpectedStatus,
  JsonObject,
  ManualTransactionInput,
  Member,
  Page,
  PublicUser,
  Role,
  RuleBundleResponse,
  RuleBundleVersion,
  ShareRule,
  Shop,
  ShopAccount,
  ShopSettings,
  ShopStats,
  SystemConfig,
  TransactionFilters,
  TransactionView,
  UnknownTemplate,
  User,
  VerificationProvider,
  VerificationResult,
  VerifyRequest,
} from './types';

const enc = encodeURIComponent;

// ---- Auth & profile (contract §4.1) ----
export const authApi = {
  register: (body: { fullName: string; phone: string; password: string; email?: string; username?: string }) =>
    api.post<AuthResponse>('/auth/register', body, { anonymous: true }),
  login: (body: { identifier: string; password: string }) =>
    api.post<AuthResponse>('/auth/login', body, { anonymous: true }),
  logout: (refreshToken: string) => api.post<void>('/auth/logout', { refreshToken }, { anonymous: true }),
  me: () => api.get<User>('/me'),
  updateMe: (body: { fullName?: string; email?: string; username?: string; locale?: string }) =>
    api.patch<User>('/me', body),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    api.post<void>('/me/password', body),
  searchUsers: (q: string) => api.get<PublicUser[]>('/users/search', { q }),
};

// ---- Devices (§4.2) ----
export const devicesApi = {
  register: (body: {
    installationId: string;
    platform: 'WEB';
    name?: string;
    appVersion?: string;
    pushProvider?: 'WEBPUSH' | 'NONE';
    pushToken?: string;
  }) => api.post<Device>('/devices', body),
  mine: () => api.get<Device[]>('/devices'),
  remove: (id: string) => api.del(`/devices/${enc(id)}`),
};

// ---- Shops, members, rules, accounts (§4.3) ----
export const shopsApi = {
  list: () => api.get<Shop[]>('/shops'),
  get: (shopId: string) => api.get<Shop>(`/shops/${enc(shopId)}`),
  create: (body: { name: string; description?: string }) => api.post<Shop>('/shops', body),
  update: (shopId: string, body: { name?: string; description?: string; settings?: DeepPartial<ShopSettings> }) =>
    api.patch<Shop>(`/shops/${enc(shopId)}`, body),
  remove: (shopId: string) => api.del(`/shops/${enc(shopId)}`),
  /** Row shapes are normalized (see lib/stats.ts): the contract leaves them open. */
  stats: async (shopId: string, from?: string, to?: string): Promise<ShopStats> =>
    normalizeStats(await api.get<RawShopStats>(`/shops/${enc(shopId)}/stats`, { from, to })),
  devices: (shopId: string) => api.get<Device[]>(`/shops/${enc(shopId)}/devices`),
  captureConfig: (shopId: string) =>
    api.get<{ shopId: string; recipients: CaptureRecipient[]; ruleBundleVersion: number; updatedAt: string }>(
      `/shops/${enc(shopId)}/capture-config`,
    ),
};

export const membersApi = {
  list: (shopId: string) => api.get<Member[]>(`/shops/${enc(shopId)}/members`),
  invite: (shopId: string, body: { userId: string; role: Role; rule?: Partial<ShareRule> }) =>
    api.post<Member>(`/shops/${enc(shopId)}/members`, body),
  update: (shopId: string, memberId: string, body: { role?: Role }) =>
    api.patch<Member>(`/shops/${enc(shopId)}/members/${enc(memberId)}`, body),
  remove: (shopId: string, memberId: string) => api.del(`/shops/${enc(shopId)}/members/${enc(memberId)}`),
  getRule: (shopId: string, memberId: string) =>
    api.get<ShareRule>(`/shops/${enc(shopId)}/members/${enc(memberId)}/rule`),
  putRule: (shopId: string, memberId: string, rule: ShareRule) =>
    api.put<ShareRule>(`/shops/${enc(shopId)}/members/${enc(memberId)}/rule`, rule),
};

export const invitationsApi = {
  mine: () => api.get<Member[]>('/me/invitations'),
  accept: (memberId: string) => api.post<Member>(`/invitations/${enc(memberId)}/accept`),
  decline: (memberId: string) => api.post<void>(`/invitations/${enc(memberId)}/decline`),
};

export const accountsApi = {
  list: (shopId: string) => api.get<ShopAccount[]>(`/shops/${enc(shopId)}/accounts`),
  create: (shopId: string, body: Omit<ShopAccount, 'id'>) =>
    api.post<ShopAccount>(`/shops/${enc(shopId)}/accounts`, body),
  update: (shopId: string, accountId: string, body: Partial<Omit<ShopAccount, 'id'>>) =>
    api.patch<ShopAccount>(`/shops/${enc(shopId)}/accounts/${enc(accountId)}`, body),
  remove: (shopId: string, accountId: string) =>
    api.del(`/shops/${enc(shopId)}/accounts/${enc(accountId)}`),
};

// ---- Transactions (§4.4) ----
export const transactionsApi = {
  list: (shopId: string, filters: TransactionFilters, cursor?: string | null, limit = 50, signal?: AbortSignal) =>
    api.get<Page<TransactionView>>(
      `/shops/${enc(shopId)}/transactions`,
      { ...filters, cursor: cursor ?? undefined, limit },
      signal,
    ),
  get: (shopId: string, id: string) => api.get<TransactionView>(`/shops/${enc(shopId)}/transactions/${enc(id)}`),
  reverify: (shopId: string, id: string) =>
    api.post<TransactionView>(`/shops/${enc(shopId)}/transactions/${enc(id)}/verify`),
  manual: (shopId: string, body: ManualTransactionInput) =>
    api.post<TransactionView>(`/shops/${enc(shopId)}/transactions/manual`, body),
  feed: (cursor?: string | null, limit = 50) =>
    api.get<Page<TransactionView>>('/feed', { cursor: cursor ?? undefined, limit }),
  ack: (acks: { deliveryId?: string; transactionId?: string; state: 'DELIVERED' | 'SEEN'; channel: Channel }[]) =>
    api.post<void>('/deliveries/ack', { acks }),
};

// ---- Verification (§4.5) ----
export const verificationApi = {
  providers: () => api.get<VerificationProvider[]>('/verification/providers'),
  verify: (body: VerifyRequest) => api.post<VerificationResult>('/verification/verify', body),
  get: (id: string) => api.get<VerificationResult>(`/verification/${enc(id)}`),
  history: (shopId: string, cursor?: string | null) =>
    api.get<Page<VerificationResult>>(`/shops/${enc(shopId)}/verifications`, { cursor: cursor ?? undefined }),
};

// ---- Expected payments (§4.6) ----
export const expectedApi = {
  create: (shopId: string, body: ExpectedPaymentInput) =>
    api.post<ExpectedPayment>(`/shops/${enc(shopId)}/expected-payments`, body),
  /** Plain array (contract §4.6). */
  list: (shopId: string, status?: ExpectedStatus) =>
    api.get<ExpectedPayment[]>(`/shops/${enc(shopId)}/expected-payments`, { status }),
  cancel: (shopId: string, id: string) => api.del(`/shops/${enc(shopId)}/expected-payments/${enc(id)}`),
};

/** The contract does not fix whether list endpoints return an array or a page; accept both. */
export function itemsOf<T>(data: T[] | Page<T> | undefined): T[] {
  if (!data) return [];
  return Array.isArray(data) ? data : data.items;
}

// ---- Rules (§4.7) ----
export const rulesApi = {
  latest: () => api.get<RuleBundleResponse | undefined>('/rules/bundle', { currentVersion: 0 }),
  publish: (bundle: JsonObject, notes?: string) =>
    api.post<{ version: number }>('/admin/rules/bundles', { bundle, notes }),
  unknown: () => api.get<UnknownTemplate[] | Page<UnknownTemplate>>('/admin/rules/unknown'),
  /** Backend extra (not in contract v1): decoded current bundle for the editor. */
  current: () => api.get<CurrentRuleBundle | null>('/admin/rules/current'),
  /** Backend extra (not in contract v1): publish history. */
  history: () => api.get<RuleBundleVersion[]>('/admin/rules/bundles'),
};

// ---- App updates (§4.8) ----
export const appApi = {
  latestAndroid: () => api.get<AndroidRelease>('/app/android/latest'),
  /** Not in contract v1 (only POST is) – the page degrades to "latest" when this 404s. */
  androidReleases: () => api.get<AndroidRelease[] | Page<AndroidRelease>>('/admin/app/android'),
  publishAndroid: (body: Omit<AndroidRelease, 'publishedAt'>) => api.post<AndroidRelease>('/admin/app/android', body),
};

// ---- Admin (§4.9) ----
export const adminApi = {
  getConfig: () => api.get<SystemConfig>('/admin/config'),
  /** Deep-merged on the server; masked secrets ("••••…") keep the stored value. */
  putConfig: (patch: DeepPartial<SystemConfig> | JsonObject) => api.put<SystemConfig>('/admin/config', patch),
  stats: () => api.get<JsonObject>('/admin/stats'),
};
