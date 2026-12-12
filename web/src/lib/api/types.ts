/**
 * Types mirroring docs/api-contract.md (v1). Keep in sync with the contract.
 * Money values are decimal strings ("1500.00"); timestamps are ISO-8601 UTC strings.
 */

export type Role = 'OWNER' | 'MANAGER' | 'CASHIER' | 'VIEWER';
export type MemberStatus = 'INVITED' | 'ACTIVE' | 'DECLINED' | 'REMOVED';
export type Direction = 'CREDIT' | 'DEBIT';
export type TxType =
  | 'TRANSFER'
  | 'PAYMENT'
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'AIRTIME'
  | 'FEE'
  | 'FALLBACK'
  | 'OTHER';
export type ParseSource = 'PATTERN' | 'FALLBACK' | 'MANUAL' | 'SERVER';
export type VerificationStatus =
  | 'PENDING'
  | 'VERIFIED'
  | 'MISMATCH'
  | 'NOT_FOUND'
  | 'UNREACHABLE'
  | 'UNSUPPORTED'
  | 'SKIPPED'
  | 'ERROR';
export type TxFlag =
  | 'SPOOF_SUSPECT'
  | 'DUPLICATE_REFERENCE'
  | 'AMOUNT_MISMATCH'
  | 'ACCOUNT_MISMATCH'
  | 'LATE_CAPTURE'
  | 'UNKNOWN_FORMAT';
export type Channel = 'REALTIME' | 'PUSH' | 'SMS' | 'EMAIL';
export type DeliveryStatus =
  | 'PENDING'
  | 'SENT'
  | 'DELIVERED'
  | 'SEEN'
  | 'FAILED'
  | 'SKIPPED'
  | 'CANCELLED';
export type SmsFallbackMode = 'OFF' | 'DEVICE' | 'GATEWAY' | 'DEVICE_THEN_GATEWAY';
export type Platform = 'ANDROID' | 'WEB' | 'IOS';
export type PushProvider = 'FCM' | 'UNIFIEDPUSH' | 'WEBPUSH' | 'NONE';
export type ExpectedStatus = 'OPEN' | 'MATCHED' | 'EXPIRED' | 'CANCELLED';

export const ROLES: Role[] = ['OWNER', 'MANAGER', 'CASHIER', 'VIEWER'];
export const DIRECTIONS: Direction[] = ['CREDIT', 'DEBIT'];
export const CHANNELS: Channel[] = ['REALTIME', 'PUSH', 'SMS', 'EMAIL'];
export const VERIFICATION_STATUSES: VerificationStatus[] = [
  'PENDING',
  'VERIFIED',
  'MISMATCH',
  'NOT_FOUND',
  'UNREACHABLE',
  'UNSUPPORTED',
  'SKIPPED',
  'ERROR',
];
export const SMS_FALLBACK_MODES: SmsFallbackMode[] = ['OFF', 'DEVICE', 'GATEWAY', 'DEVICE_THEN_GATEWAY'];
export const TX_TYPES: TxType[] = [
  'TRANSFER',
  'PAYMENT',
  'DEPOSIT',
  'WITHDRAWAL',
  'AIRTIME',
  'FEE',
  'FALLBACK',
  'OTHER',
];

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: { field?: string; issue?: string }[];
  };
  requestId?: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface User {
  id: string;
  fullName: string;
  username: string | null;
  phone: string;
  email: string | null;
  isAdmin: boolean;
  locale: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  fullName: string;
  username: string | null;
  phoneMasked: string;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface AuthResponse {
  user: User;
  tokens: Tokens;
}

export interface ShopSettings {
  timezone: string;
  currency: string;
  escalation: {
    smsAfterSeconds: number;
    emailAfterSeconds: number;
    smsImmediatelyWhenOffline: boolean;
  };
  smsFallback: { mode: SmsFallbackMode; maxPerDay: number };
  smsTemplate: string;
  verification: { auto: boolean; requireForNotify: boolean; amountTolerance: string };
  capture: { silentAlertMinutes: number; storeRawSms: boolean; lateCaptureMinutes: number };
  fraud: { rejectNumericSenders: boolean; flagDuplicateReference: boolean };
  /** Shop-wide ceiling over every member's own rule (owners exempt). Older servers omit it. */
  sharing?: SharingPolicy;
}

export interface SharingPolicy {
  directions: Direction[];
  /** Provider keys members may see; empty = every bank and wallet. */
  providers: string[];
  minAmount: string | null;
  maxAmount: string | null;
  fields: ShareRuleFields;
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

export interface Shop {
  id: string;
  name: string;
  description: string | null;
  myRole: Role;
  createdAt: string;
  settings: ShopSettings;
}

export interface ShareRuleFields {
  showBalance: boolean;
  showCounterparty: boolean;
  showReason: boolean;
  showReference: boolean;
  showAccount: boolean;
  showFee: boolean;
}

export interface QuietHours {
  start: string;
  end: string;
}

export interface ShareRule {
  enabled: boolean;
  directions: Direction[];
  minAmount: string | null;
  maxAmount: string | null;
  providers: string[];
  accountIds: string[];
  fields: ShareRuleFields;
  channels: Record<Channel, boolean>;
  smsPhone: string | null;
  email: string | null;
  quietHours: QuietHours | null;
}

export interface Member {
  id: string;
  shopId: string;
  user: PublicUser;
  role: Role;
  status: MemberStatus;
  invitedBy: string | null;
  createdAt: string;
  rule: ShareRule;
  shop?: Shop;
}

export interface ShopAccount {
  id: string;
  provider: string;
  label: string;
  accountSuffix: string;
  holderName: string | null;
  active: boolean;
}

export interface DeviceHealth {
  smsPermission: boolean;
  notificationPermission: boolean;
  batteryOptimizationIgnored: boolean;
  notificationListener: boolean;
  lastSmsAt: string | null;
  pendingOutbox: number;
  simCount: number;
  oem: string | null;
  /** Banks the phone sends; the others stay on the phone. null or absent = every bank. Set on the phone. */
  uploadProviders?: string[] | null;
}

export interface Device {
  id: string;
  installationId: string;
  platform: Platform;
  name: string | null;
  model: string | null;
  osVersion: string | null;
  appVersion: string | null;
  pushProvider: PushProvider;
  hasPushToken: boolean;
  captureShopId: string | null;
  capabilities: { smsCapture: boolean; smsSend: boolean };
  health: DeviceHealth | null;
  lastSeenAt: string | null;
}

export interface VerificationCheck {
  name: string;
  ok: boolean;
  detail?: string | null;
}

export interface VerificationSummary {
  status: VerificationStatus;
  checkedAt: string | null;
  payerName: string | null;
  receiverName: string | null;
  verifiedAmount: string | null;
  sourceUrl: string | null;
  checks: VerificationCheck[];
}

export interface TransactionView {
  id: string;
  shopId: string;
  shopName: string;
  provider: string;
  providerName: string;
  direction: Direction;
  type: TxType;
  amount: string;
  currency: string;
  fee: string | null;
  counterparty: string | null;
  counterpartyAccount: string | null;
  reference: string | null;
  reason: string | null;
  balance: string | null;
  accountId: string | null;
  occurredAt: string;
  receivedAt: string;
  createdAt: string;
  parseSource: ParseSource;
  ruleVersion: number | null;
  verification: VerificationSummary;
  flags: TxFlag[];
  hidden: string[];
  summary: string;
  capturedBy: { deviceId: string; deviceName: string | null } | null;
  cursor: string;
  deliveries?: Delivery[];
}

export interface Delivery {
  id: string;
  transactionId: string;
  userId: string;
  channel: Channel;
  status: DeliveryStatus;
  attempts: number;
  provider: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionFilters {
  direction?: Direction;
  provider?: string;
  status?: VerificationStatus;
  from?: string;
  to?: string;
  q?: string;
  minAmount?: string;
  maxAmount?: string;
}

export interface ManualTransactionInput {
  provider: string;
  direction: Direction;
  amount: string;
  reference?: string;
  counterparty?: string;
  reason?: string;
  occurredAt?: string;
}

export type VerificationProviderStatus = 'WORKING' | 'BETA' | 'GEO_RESTRICTED' | 'DISABLED';

export interface VerificationProvider {
  id: string;
  name: string;
  type: string;
  status: VerificationProviderStatus;
  requiresAccount: boolean;
  accountDigits: number | null;
  requiresPhone: boolean;
  inputHint: string | null;
}

export interface VerifyRequest {
  provider?: string;
  reference?: string;
  receiptUrl?: string;
  qrData?: string;
  accountSuffix?: string;
  phoneNumber?: string;
  shopId?: string;
  expectedAmount?: string;
}

export interface VerificationResult {
  id: string;
  status: VerificationStatus;
  provider: string | null;
  reference: string | null;
  amount: string | null;
  currency: string | null;
  payerName: string | null;
  payerAccount: string | null;
  receiverName: string | null;
  receiverAccount: string | null;
  date: string | null;
  reason: string | null;
  sourceUrl: string | null;
  receiptSha256: string | null;
  cached: boolean;
  durationMs: number | null;
  checks: VerificationCheck[];
  error: string | null;
  createdAt: string;
}

export interface ExpectedPayment {
  id: string;
  shopId: string;
  amount: string;
  tolerance: string;
  provider: string | null;
  note: string | null;
  status: ExpectedStatus;
  createdBy: string;
  matchedTransactionId: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface ExpectedPaymentInput {
  amount: string;
  tolerance?: string;
  provider?: string;
  note?: string;
  expiresInMinutes?: number;
}

export interface CaptureRecipient {
  userId: string;
  fullName: string;
  smsPhone: string | null;
  rule: ShareRule;
}

/**
 * Stats response. The contract specifies `totals`; the per-day / per-provider row shapes are
 * assumed here (see web/README.md, "Backend expectations").
 */
export interface StatsTotals {
  credit: string;
  debit: string;
  count: number;
}

export interface StatsByDay {
  date: string;
  credit: string;
  debit: string;
  count: number;
}

export interface StatsByProvider {
  provider: string;
  providerName?: string;
  credit: string;
  debit: string;
  count: number;
}

export interface ShopStats {
  totals: StatsTotals;
  byProvider: StatsByProvider[];
  byDay: StatsByDay[];
  verification: Partial<Record<VerificationStatus, number>>;
}

export interface RuleBundleResponse {
  version: number;
  minAppVersion: number;
  createdAt: string;
  expiresAt: string | null;
  keyId: string;
  bundle: string;
  signature: string;
}

export interface UnknownTemplate {
  skeletonHash: string;
  skeleton: string;
  sender: string;
  providerGuess: string | null;
  count: number;
  firstSeenAt?: string;
  lastSeenAt?: string;
}

export interface AndroidRelease {
  versionCode: number;
  versionName: string;
  url: string;
  sha256: string;
  /** null when the release was published without a size. */
  sizeBytes: number | null;
  minSupportedVersionCode: number;
  changelog: string | null;
  publishedAt: string;
}

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** `GET /admin/rules/current` (backend extra, not in contract v1): the decoded current bundle. */
export interface CurrentRuleBundle {
  version: number;
  bundle: JsonObject;
}

/** `GET /admin/rules/bundles` (backend extra, not in contract v1): publish history. */
export interface RuleBundleVersion {
  version: number;
  notes: string | null;
  createdAt: string;
  createdById: string | null;
  minAppVersion: number;
  keyId: string;
}

export const SMS_GATEWAYS = ['AFROMESSAGE', 'GEEZSMS', 'LOG', 'NONE'] as const;
export type SmsGateway = (typeof SMS_GATEWAYS)[number];

/** Per-verifier override: disable it, move it to a new https origin, or relax TLS. */
export interface VerifierOverride {
  enabled?: boolean;
  origin?: string;
  tls?: 'strict' | 'insecure';
}

/**
 * `GET/PUT /admin/config` (contract §4.9; mirrors the backend's systemConfigSchema). Secrets
 * (AfroMessage/GeezSMS tokens, SMTP password, verification HTTP proxy) come back masked ("••••1234");
 * a masked value sent back keeps the stored secret.
 */
export interface SystemConfig {
  registration: { open: boolean };
  sms: {
    provider: SmsGateway;
    afromessage: { baseUrl: string; token: string | null; identifier: string | null; sender: string | null; callbackUrl: string | null };
    geezsms: { baseUrl: string; token: string | null; shortcodeId: string | null };
    defaultMaxPerShopPerDay: number;
  };
  smtp: { enabled: boolean; host: string | null; port: number; secure: boolean; user: string | null; password: string | null; from: string };
  push: { fcmEnabled: boolean; unifiedPushEnabled: boolean; unifiedPushAllowedHosts: string[] };
  verification: {
    enabled: boolean;
    timeoutMs: number;
    /** Secret (may contain credentials): returned masked. */
    httpProxy: string | null;
    cacheHours: number;
    /** Keyed by verifier id (GET /verification/providers → id), not by rule-bundle provider key. */
    providers: Record<string, VerifierOverride>;
  };
  capture: { silentCheckIntervalMinutes: number };
}
