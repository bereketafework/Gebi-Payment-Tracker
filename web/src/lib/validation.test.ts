import { describe, expect, it } from 'vitest';
import type { ShareRule } from './api/types';
import { normalizeEthiopianPhone, ruleToDraft, validateShareRule, validateShopSettings } from './validation';

const baseRule: ShareRule = {
  enabled: true,
  directions: ['CREDIT'],
  minAmount: null,
  maxAmount: null,
  providers: [],
  accountIds: [],
  fields: {
    showBalance: false,
    showCounterparty: true,
    showReason: true,
    showReference: true,
    showAccount: false,
    showFee: false,
  },
  channels: { REALTIME: true, PUSH: true, SMS: true, EMAIL: false },
  smsPhone: null,
  email: null,
  quietHours: null,
};

describe('normalizeEthiopianPhone', () => {
  it.each([
    ['0911223344', '+251911223344'],
    ['911223344', '+251911223344'],
    ['251911223344', '+251911223344'],
    ['+251 911-22-33-44', '+251911223344'],
    ['0711223344', '+251711223344'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeEthiopianPhone(input)).toBe(expected);
  });

  it('rejects non-mobile numbers', () => {
    expect(normalizeEthiopianPhone('0111223344')).toBeNull();
    expect(normalizeEthiopianPhone('12345')).toBeNull();
    expect(normalizeEthiopianPhone('CBE')).toBeNull();
  });
});

describe('validateShareRule', () => {
  it('accepts and normalizes a valid rule', () => {
    const draft = { ...ruleToDraft(baseRule), minAmount: '1,500', maxAmount: '20000', smsPhone: '0911223344' };
    const res = validateShareRule(draft);
    expect(res.errors).toEqual({});
    expect(res.value?.minAmount).toBe('1500.00');
    expect(res.value?.maxAmount).toBe('20000.00');
    expect(res.value?.smsPhone).toBe('+251911223344');
  });

  it('treats empty bounds as unbounded', () => {
    const res = validateShareRule(ruleToDraft(baseRule));
    expect(res.value?.minAmount).toBeNull();
    expect(res.value?.maxAmount).toBeNull();
  });

  it('rejects min > max and malformed amounts', () => {
    expect(validateShareRule({ ...ruleToDraft(baseRule), minAmount: '500', maxAmount: '100' }).errors.maxAmount).toBeDefined();
    expect(validateShareRule({ ...ruleToDraft(baseRule), minAmount: '1.234' }).errors.minAmount).toBeDefined();
    expect(validateShareRule({ ...ruleToDraft(baseRule), minAmount: '-5' }).errors.minAmount).toBeDefined();
  });

  it('validates contact overrides', () => {
    const res = validateShareRule({ ...ruleToDraft(baseRule), smsPhone: '12', email: 'nope' });
    expect(res.errors.smsPhone).toBeDefined();
    expect(res.errors.email).toBeDefined();
    expect(res.value).toBeUndefined();
  });

  it('validates quiet hours', () => {
    const bad = validateShareRule({ ...ruleToDraft(baseRule), quietHours: { start: '25:00', end: '06:00' } });
    expect(bad.errors['quietHours.start']).toBeDefined();
    const same = validateShareRule({ ...ruleToDraft(baseRule), quietHours: { start: '22:00', end: '22:00' } });
    expect(same.errors['quietHours.end']).toBeDefined();
    const ok = validateShareRule({ ...ruleToDraft(baseRule), quietHours: { start: '22:00', end: '06:00' } });
    expect(ok.value?.quietHours).toEqual({ start: '22:00', end: '06:00' });
  });

  it('warns when the member would never be notified', () => {
    const res = validateShareRule({
      ...ruleToDraft(baseRule),
      directions: [],
      channels: { REALTIME: false, PUSH: false, SMS: false, EMAIL: false },
    });
    expect(res.warnings).toHaveLength(2);
    expect(res.value).toBeDefined();
  });

  it('dedupes provider and account lists and orders directions', () => {
    const res = validateShareRule({
      ...ruleToDraft(baseRule),
      directions: ['DEBIT', 'CREDIT'],
      providers: ['cbe', 'cbe', 'telebirr'],
    });
    expect(res.value?.directions).toEqual(['CREDIT', 'DEBIT']);
    expect(res.value?.providers).toEqual(['cbe', 'telebirr']);
  });
});

describe('validateShopSettings', () => {
  it('flags invalid escalation ordering and values', () => {
    const errors = validateShopSettings({ escalation: { smsAfterSeconds: 300, emailAfterSeconds: 60 } });
    expect(errors['escalation.emailAfterSeconds']).toBeDefined();
    expect(validateShopSettings({ smsFallback: { maxPerDay: -1 } })['smsFallback.maxPerDay']).toBeDefined();
    expect(validateShopSettings({ verification: { amountTolerance: 'x' } })['verification.amountTolerance']).toBeDefined();
    expect(validateShopSettings({ smsTemplate: '  ' }).smsTemplate).toBeDefined();
    expect(validateShopSettings({ escalation: { smsAfterSeconds: 45, emailAfterSeconds: 300 } })).toEqual({});
  });
});
