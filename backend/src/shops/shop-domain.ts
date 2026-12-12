/**
 * Pure shop domain logic: settings & share-rule schemas/defaults, rule matching, field masking and
 * SMS template rendering. No I/O — unit tested in test/shop-domain.spec.ts.
 */
import { z } from 'zod';
import { compareMoney, formatMoney, normalizeMoney } from '../common/money.ts';
import { deepMerge } from '../common/util.ts';

// ---------------------------------------------------------------------------------------------
// Shop settings
// ---------------------------------------------------------------------------------------------
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be HH:mm');

const moneyOrNull = z
  .union([z.string(), z.number(), z.null()])
  .transform((v, ctx) => {
    if (v === null || v === '') return null;
    const n = normalizeMoney(v);
    if (n === null) {
      ctx.addIssue({ code: 'custom', message: 'must be a decimal amount or null' });
      return z.NEVER;
    }
    return n;
  });

const fieldsSchema = z.object({
  showBalance: z.boolean(),
  showCounterparty: z.boolean(),
  showReason: z.boolean(),
  showReference: z.boolean(),
  showAccount: z.boolean(),
  showFee: z.boolean(),
});

/**
 * Shop-wide sharing rule, set by the owner: a ceiling over every member's own rule. It applies to every
 * member except owners (managers included). A member's own rule can only narrow it further.
 */
export const sharingPolicySchema = z
  .object({
    /** Money in, money out, or both. */
    directions: z.array(z.enum(['CREDIT', 'DEBIT'])).min(1).max(2),
    /** Rule-bundle provider keys members may see; empty = every bank and wallet. */
    providers: z.array(z.string().min(1).max(40)).max(64),
    minAmount: moneyOrNull,
    maxAmount: moneyOrNull,
    fields: fieldsSchema,
  })
  .refine((p) => p.minAmount === null || p.maxAmount === null || compareMoney(p.minAmount, p.maxAmount) <= 0, {
    message: 'minAmount must be ≤ maxAmount',
    path: ['minAmount'],
  });
export type SharingPolicy = z.infer<typeof sharingPolicySchema>;

export const OPEN_SHARING_POLICY: SharingPolicy = {
  directions: ['CREDIT', 'DEBIT'],
  providers: [],
  minAmount: null,
  maxAmount: null,
  fields: { showBalance: true, showCounterparty: true, showReason: true, showReference: true, showAccount: true, showFee: true },
};

export const shopSettingsSchema = z.object({
  timezone: z.string().default('Africa/Addis_Ababa'),
  currency: z.string().default('ETB'),
  escalation: z.object({
    smsAfterSeconds: z.number().int().min(0).max(86_400),
    emailAfterSeconds: z.number().int().min(0).max(7 * 86_400),
    smsImmediatelyWhenOffline: z.boolean(),
  }),
  smsFallback: z.object({
    mode: z.enum(['OFF', 'DEVICE', 'GATEWAY', 'DEVICE_THEN_GATEWAY']),
    maxPerDay: z.number().int().min(0).max(100_000),
  }),
  smsTemplate: z.string().min(1).max(480),
  verification: z.object({
    auto: z.boolean(),
    requireForNotify: z.boolean(),
    amountTolerance: z.string().regex(/^\d+(\.\d{1,2})?$/),
  }),
  capture: z.object({
    silentAlertMinutes: z.number().int().min(5).max(10_080),
    storeRawSms: z.boolean(),
    lateCaptureMinutes: z.number().int().min(1).max(1_440),
  }),
  fraud: z.object({ rejectNumericSenders: z.boolean(), flagDuplicateReference: z.boolean() }),
  sharing: sharingPolicySchema,
});
export type ShopSettings = z.infer<typeof shopSettingsSchema>;

export const DEFAULT_SMS_TEMPLATE =
  '{dirSign}{amount} {currency} {bank} {fromTo} {counterparty}. Ref {reference}. {verification}{balanceText}';

export const DEFAULT_SHOP_SETTINGS: ShopSettings = {
  timezone: 'Africa/Addis_Ababa',
  currency: 'ETB',
  escalation: { smsAfterSeconds: 45, emailAfterSeconds: 300, smsImmediatelyWhenOffline: true },
  smsFallback: { mode: 'DEVICE_THEN_GATEWAY', maxPerDay: 200 },
  smsTemplate: DEFAULT_SMS_TEMPLATE,
  verification: { auto: true, requireForNotify: false, amountTolerance: '0.00' },
  capture: { silentAlertMinutes: 120, storeRawSms: false, lateCaptureMinutes: 10 },
  fraud: { rejectNumericSenders: true, flagDuplicateReference: true },
  sharing: OPEN_SHARING_POLICY,
};

/** Stored JSON (possibly partial/legacy) → complete, validated settings. */
export function resolveShopSettings(stored: unknown): ShopSettings {
  const merged = deepMerge(structuredClone(DEFAULT_SHOP_SETTINGS), stored ?? {});
  const parsed = shopSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : structuredClone(DEFAULT_SHOP_SETTINGS);
}

export const shopSettingsPatchSchema = z.record(z.string(), z.unknown());

// ---------------------------------------------------------------------------------------------
// Share rules
// ---------------------------------------------------------------------------------------------
export const CHANNELS = ['REALTIME', 'PUSH', 'SMS', 'EMAIL'] as const;
export type ChannelName = (typeof CHANNELS)[number];

export const shareRuleSchema = z
  .object({
    enabled: z.boolean(),
    directions: z.array(z.enum(['CREDIT', 'DEBIT'])).max(2),
    minAmount: moneyOrNull,
    maxAmount: moneyOrNull,
    providers: z.array(z.string().min(1).max(40)).max(64),
    accountIds: z.array(z.string().uuid()).max(64),
    fields: fieldsSchema,
    channels: z.object({ REALTIME: z.boolean(), PUSH: z.boolean(), SMS: z.boolean(), EMAIL: z.boolean() }),
    smsPhone: z.string().nullable(),
    email: z.string().email().nullable(),
    quietHours: z.object({ start: hhmm, end: hhmm }).nullable(),
  })
  .refine((r) => r.minAmount === null || r.maxAmount === null || compareMoney(r.minAmount, r.maxAmount) <= 0, {
    message: 'minAmount must be ≤ maxAmount',
    path: ['minAmount'],
  });
export type ShareRule = z.infer<typeof shareRuleSchema>;

export const DEFAULT_STAFF_RULE: ShareRule = {
  enabled: true,
  directions: ['CREDIT'],
  minAmount: null,
  maxAmount: null,
  providers: [],
  accountIds: [],
  fields: { showBalance: false, showCounterparty: true, showReason: true, showReference: true, showAccount: false, showFee: false },
  channels: { REALTIME: true, PUSH: true, SMS: true, EMAIL: false },
  smsPhone: null,
  email: null,
  quietHours: null,
};

export const DEFAULT_OWNER_RULE: ShareRule = {
  ...DEFAULT_STAFF_RULE,
  directions: ['CREDIT', 'DEBIT'],
  fields: { showBalance: true, showCounterparty: true, showReason: true, showReference: true, showAccount: true, showFee: true },
  channels: { REALTIME: true, PUSH: true, SMS: false, EMAIL: false },
};

export function resolveShareRule(stored: unknown, fallback: ShareRule = DEFAULT_STAFF_RULE): ShareRule {
  const merged = deepMerge(structuredClone(fallback), stored ?? {});
  const parsed = shareRuleSchema.safeParse(merged);
  return parsed.success ? parsed.data : structuredClone(fallback);
}

export interface RuleSubject {
  direction: 'CREDIT' | 'DEBIT';
  amount: string;
  provider: string;
  accountId: string | null;
}

/** Does a transaction pass a member's share rule? (Direction, amount band, providers, accounts.) */
export function ruleMatches(rule: ShareRule, tx: RuleSubject): boolean {
  if (!rule.enabled) return false;
  if (!rule.directions.includes(tx.direction)) return false;
  if (rule.minAmount !== null && compareMoney(tx.amount, rule.minAmount) < 0) return false;
  if (rule.maxAmount !== null && compareMoney(tx.amount, rule.maxAmount) > 0) return false;
  if (rule.providers.length > 0 && !rule.providers.includes(tx.provider)) return false;
  if (rule.accountIds.length > 0 && (!tx.accountId || !rule.accountIds.includes(tx.accountId))) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------
// Shop-wide sharing policy ∩ member rule
// ---------------------------------------------------------------------------------------------
type FieldFlags = ShareRule['fields'];
const FIELD_KEYS = Object.keys(OPEN_SHARING_POLICY.fields) as Array<keyof FieldFlags>;

export const isOpenPolicy = (p: SharingPolicy): boolean =>
  p.directions.length === 2 &&
  p.providers.length === 0 &&
  p.minAmount === null &&
  p.maxAmount === null &&
  FIELD_KEYS.every((k) => p.fields[k]);

const maxMoney = (a: string | null, b: string | null) => (a === null ? b : b === null ? a : compareMoney(a, b) >= 0 ? a : b);
const minMoney = (a: string | null, b: string | null) => (a === null ? b : b === null ? a : compareMoney(a, b) <= 0 ? a : b);

/** A member's rule narrowed by the shop policy: directions, banks and amount band intersect, fields AND. */
export function narrowRule(rule: ShareRule, policy: SharingPolicy): ShareRule {
  const directions = rule.directions.filter((d) => policy.directions.includes(d));
  let providers = rule.providers;
  let noBankLeft = false;
  if (policy.providers.length > 0) {
    providers = rule.providers.length === 0 ? [...policy.providers] : rule.providers.filter((p) => policy.providers.includes(p));
    noBankLeft = providers.length === 0;
  }
  return {
    ...rule,
    enabled: rule.enabled && directions.length > 0 && !noBankLeft,
    directions,
    providers,
    minAmount: maxMoney(rule.minAmount, policy.minAmount),
    maxAmount: minMoney(rule.maxAmount, policy.maxAmount),
    fields: Object.fromEntries(FIELD_KEYS.map((k) => [k, rule.fields[k] && policy.fields[k]])) as FieldFlags,
  };
}

/**
 * What one member may see and be told in a shop.
 * - `rule`: their own rule narrowed by the shop policy (decides notifications).
 * - `limit`: what they may see at all; null = everything (owners, and managers under an open policy).
 * - `fields`: which fields they see; null = all of them.
 * - `hideSpoof`: suspected fakes are never shown to staff (managers handle them).
 */
export interface MemberAccess {
  role: string;
  rule: ShareRule;
  limit: ShareRule | null;
  fields: FieldFlags | null;
  hideSpoof: boolean;
}

export function memberAccess(role: string, stored: unknown, policy: SharingPolicy = OPEN_SHARING_POLICY): MemberAccess {
  const manager = role === 'OWNER' || role === 'MANAGER';
  const own = resolveShareRule(stored, manager ? DEFAULT_OWNER_RULE : DEFAULT_STAFF_RULE);
  if (role === 'OWNER') return { role, rule: own, limit: null, fields: null, hideSpoof: false };
  const rule = narrowRule(own, policy);
  if (manager) {
    if (isOpenPolicy(policy)) return { role, rule, limit: null, fields: null, hideSpoof: false };
    // Managers otherwise see every transaction: only the policy limits them, notifications stay their own.
    const limit = narrowRule({ ...DEFAULT_OWNER_RULE, enabled: true }, policy);
    return { role, rule, limit: { ...limit, enabled: limit.directions.length > 0 && limit.enabled }, fields: limit.fields, hideSpoof: false };
  }
  return { role, rule, limit: rule, fields: rule.fields, hideSpoof: true };
}

/** May this member see the transaction at all (feed, history, detail)? */
export function accessAllows(a: MemberAccess, tx: RuleSubject & { spoof?: boolean }): boolean {
  if (a.hideSpoof && tx.spoof) return false;
  if (!a.limit) return true;
  return ruleMatches(a.limit, tx);
}

/** Is `at` inside the quiet-hours window (evaluated in the shop timezone)? Handles windows crossing midnight. */
export function inQuietHours(rule: ShareRule, at: Date, timezone = 'Africa/Addis_Ababa'): boolean {
  if (!rule.quietHours) return false;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(at);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  const now = h * 60 + m;
  const [sh, sm] = rule.quietHours.start.split(':').map(Number);
  const [eh, em] = rule.quietHours.end.split(':').map(Number);
  const start = sh * 60 + sm;
  const end = eh * 60 + em;
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

// ---------------------------------------------------------------------------------------------
// Field masking (projection) & SMS rendering
// ---------------------------------------------------------------------------------------------
export interface MaskableTx {
  balance: string | null;
  counterparty: string | null;
  counterpartyAccount: string | null;
  reason: string | null;
  reference: string | null;
  fee: string | null;
}

export const FIELD_MAP: Array<[keyof ShareRule['fields'], Array<keyof MaskableTx>]> = [
  ['showBalance', ['balance']],
  ['showCounterparty', ['counterparty']],
  ['showAccount', ['counterpartyAccount']],
  ['showReason', ['reason']],
  ['showReference', ['reference']],
  ['showFee', ['fee']],
];

/** Returns a copy with hidden fields nulled, plus the list of hidden field names. */
export function applyFieldMask<T extends MaskableTx>(tx: T, fields: ShareRule['fields'] | null): { tx: T; hidden: string[] } {
  if (!fields) return { tx, hidden: [] };
  const out = { ...tx };
  const hidden: string[] = [];
  for (const [flag, keys] of FIELD_MAP) {
    if (!fields[flag]) {
      for (const k of keys) {
        (out as MaskableTx)[k] = null;
        hidden.push(k);
      }
    }
  }
  return { tx: out, hidden };
}

export interface TemplateInput extends MaskableTx {
  direction: 'CREDIT' | 'DEBIT';
  amount: string;
  currency: string;
  providerShort: string;
  verificationStatus: string;
  occurredAt: Date;
  timezone: string;
  shopName: string;
}

/** Renders the shop SMS template. Hidden/null placeholders render empty; whitespace is collapsed. */
export function renderSmsTemplate(template: string, t: TemplateInput): string {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: t.timezone,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(t.occurredAt);
  const verification =
    t.verificationStatus === 'VERIFIED'
      ? 'Verified. '
      : t.verificationStatus === 'PENDING'
        ? ''
        : `Check: ${t.verificationStatus}. `;
  const vars: Record<string, string> = {
    dirSign: t.direction === 'CREDIT' ? '+' : '-',
    direction: t.direction === 'CREDIT' ? 'IN' : 'OUT',
    amount: formatMoney(t.amount),
    currency: t.currency,
    bank: t.providerShort,
    fromTo: t.counterparty ? (t.direction === 'CREDIT' ? 'from' : 'to') : '',
    counterparty: t.counterparty ?? '',
    reference: t.reference ?? '-',
    reason: t.reason ?? '',
    balance: t.balance ? formatMoney(t.balance) : '',
    balanceText: t.balance ? ` Bal ${formatMoney(t.balance)}` : '',
    fee: t.fee ? formatMoney(t.fee) : '',
    time,
    verification,
    status: t.verificationStatus,
    shop: t.shopName,
  };
  return template
    .replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,])/g, '$1')
    .trim();
}
