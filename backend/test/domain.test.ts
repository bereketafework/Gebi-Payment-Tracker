import { describe, expect, it } from 'vitest';
import { compareMoney, formatMoney, normalizeMoney, withinTolerance } from '../src/common/money.ts';
import {
  applyFieldMask,
  DEFAULT_OWNER_RULE,
  DEFAULT_SHOP_SETTINGS,
  DEFAULT_STAFF_RULE,
  inQuietHours,
  renderSmsTemplate,
  resolveShareRule,
  resolveShopSettings,
  ruleMatches,
  type ShareRule,
} from '../src/shops/shop-domain.ts';

describe('money', () => {
  it('normalizes bank formats to 2-dp strings', () => {
    expect(normalizeMoney('1,500')).toBe('1500.00');
    expect(normalizeMoney('25,000.5')).toBe('25000.50');
    expect(normalizeMoney(' 3 200.005 ')).toBe('3200.01'); // HALF_UP
    expect(normalizeMoney('abc')).toBeNull();
    expect(normalizeMoney(null)).toBeNull();
  });

  it('compares exactly (no float drift)', () => {
    expect(compareMoney('0.30', '0.10')).toBe(1);
    expect(compareMoney('1500.00', '1500.00')).toBe(0);
    expect(withinTolerance('1499.50', '1500.00', '0.50')).toBe(true);
    expect(withinTolerance('1499.49', '1500.00', '0.50')).toBe(false);
    expect(formatMoney('1234567.80')).toBe('1,234,567.80');
  });
});

const subject = (o: Partial<{ direction: 'CREDIT' | 'DEBIT'; amount: string; provider: string; accountId: string | null }> = {}) => ({
  direction: 'CREDIT' as const,
  amount: '750.00',
  provider: 'cbe',
  accountId: null,
  ...o,
});

describe('share rules', () => {
  it('staff default: credits only, any amount', () => {
    expect(ruleMatches(DEFAULT_STAFF_RULE, subject())).toBe(true);
    expect(ruleMatches(DEFAULT_STAFF_RULE, subject({ direction: 'DEBIT' }))).toBe(false);
  });

  it('amount band "only more than 500"', () => {
    const rule: ShareRule = { ...DEFAULT_STAFF_RULE, minAmount: '500.00' };
    expect(ruleMatches(rule, subject({ amount: '499.99' }))).toBe(false);
    expect(ruleMatches(rule, subject({ amount: '500.00' }))).toBe(true);
    expect(ruleMatches({ ...rule, maxAmount: '1000.00' }, subject({ amount: '1000.01' }))).toBe(false);
  });

  it('provider and account filters', () => {
    const rule: ShareRule = { ...DEFAULT_STAFF_RULE, providers: ['telebirr'], accountIds: ['acc-1'] };
    expect(ruleMatches(rule, subject({ provider: 'cbe', accountId: 'acc-1' }))).toBe(false);
    expect(ruleMatches(rule, subject({ provider: 'telebirr', accountId: null }))).toBe(false);
    expect(ruleMatches(rule, subject({ provider: 'telebirr', accountId: 'acc-1' }))).toBe(true);
  });

  it('resolveShareRule merges partial stored rules and rejects invalid ones', () => {
    expect(resolveShareRule({ minAmount: '500.00' }).minAmount).toBe('500.00');
    expect(resolveShareRule({ minAmount: '900.00', maxAmount: '100.00' })).toEqual(DEFAULT_STAFF_RULE);
    expect(resolveShareRule(null, DEFAULT_OWNER_RULE).directions).toEqual(['CREDIT', 'DEBIT']);
  });

  it('quiet hours across midnight in Addis Ababa time (UTC+3)', () => {
    const rule: ShareRule = { ...DEFAULT_STAFF_RULE, quietHours: { start: '22:00', end: '06:00' } };
    expect(inQuietHours(rule, new Date('2026-12-10T20:30:00Z'))).toBe(true); // 23:30 EAT
    expect(inQuietHours(rule, new Date('2026-12-10T02:00:00Z'))).toBe(true); // 05:00 EAT
    expect(inQuietHours(rule, new Date('2026-12-10T03:00:00Z'))).toBe(false); // 06:00 EAT
    expect(inQuietHours(DEFAULT_STAFF_RULE, new Date())).toBe(false);
  });

  it('field mask hides balance from staff', () => {
    const tx = { balance: '10000.00', counterparty: 'ABEBE', counterpartyAccount: '1000123', reason: 'rent', reference: 'FT1', fee: '5.00' };
    const { tx: masked, hidden } = applyFieldMask(tx, DEFAULT_STAFF_RULE.fields);
    expect(masked.balance).toBeNull();
    expect(masked.counterpartyAccount).toBeNull();
    expect(masked.counterparty).toBe('ABEBE');
    expect(hidden).toEqual(expect.arrayContaining(['balance', 'counterpartyAccount', 'fee']));
    expect(applyFieldMask(tx, null).tx).toBe(tx);
  });
});

describe('SMS template', () => {
  const base = {
    direction: 'CREDIT' as const,
    amount: '1500.00',
    currency: 'ETB',
    providerShort: 'CBE',
    verificationStatus: 'VERIFIED',
    occurredAt: new Date('2026-12-10T07:15:00Z'),
    timezone: 'Africa/Addis_Ababa',
    shopName: 'Bole Mini Market',
    balance: '20000.00',
    counterparty: 'ABEBE KEBEDE',
    counterpartyAccount: null,
    reason: null,
    reference: 'FT24345ABCDE',
    fee: null,
  };

  it('renders the default template', () => {
    expect(renderSmsTemplate(DEFAULT_SHOP_SETTINGS.smsTemplate, base)).toBe(
      '+1,500.00 ETB CBE from ABEBE KEBEDE. Ref FT24345ABCDE. Verified. Bal 20,000.00',
    );
  });

  it('drops hidden fields cleanly', () => {
    const text = renderSmsTemplate(DEFAULT_SHOP_SETTINGS.smsTemplate, { ...base, balance: null, counterparty: null, verificationStatus: 'PENDING' });
    expect(text).toBe('+1,500.00 ETB CBE. Ref FT24345ABCDE.');
  });

  it('supports time and shop placeholders', () => {
    expect(renderSmsTemplate('{shop}: {direction} {amount} at {time}', base)).toBe('Bole Mini Market: IN 1,500.00 at 10/12, 10:15');
  });

  it('shop settings resolve with defaults', () => {
    const s = resolveShopSettings({ escalation: { smsAfterSeconds: 90 } });
    expect(s.escalation.smsAfterSeconds).toBe(90);
    expect(s.escalation.emailAfterSeconds).toBe(DEFAULT_SHOP_SETTINGS.escalation.emailAfterSeconds);
  });
});
