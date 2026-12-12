import { describe, expect, it } from 'vitest';
import { describePolicy, draftToPolicy, isOpenPolicy, OPEN_POLICY, policyToDraft } from './sharing-policy';

describe('shop-wide sharing policy', () => {
  it('older servers without a policy behave as open', () => {
    expect(isOpenPolicy(undefined)).toBe(true);
    expect(draftToPolicy(policyToDraft(undefined)).value).toEqual(OPEN_POLICY);
    expect(describePolicy(undefined)).toMatch(/No shop-wide limit/);
  });

  it('round-trips and normalizes amounts', () => {
    const d = { ...policyToDraft(OPEN_POLICY), directions: ['CREDIT' as const], onlySomeBanks: true, providers: ['cbe', 'telebirr', 'cbe'], minAmount: '1,000', maxAmount: '' };
    const { value, errors } = draftToPolicy(d);
    expect(errors).toEqual({});
    expect(value).toMatchObject({ directions: ['CREDIT'], providers: ['cbe', 'telebirr'], minAmount: '1000.00', maxAmount: null });
    expect(describePolicy(value!)).toBe('Money in only · CBE, telebirr · 1,000.00 ETB or more');
  });

  it('turning "only some banks" off shares every bank', () => {
    expect(draftToPolicy({ ...policyToDraft(OPEN_POLICY), onlySomeBanks: false, providers: ['cbe'] }).value?.providers).toEqual([]);
  });

  it('rejects impossible rules', () => {
    const base = policyToDraft(OPEN_POLICY);
    expect(draftToPolicy({ ...base, directions: [] }).errors).toHaveProperty(['sharing.directions']);
    expect(draftToPolicy({ ...base, onlySomeBanks: true, providers: [] }).errors).toHaveProperty(['sharing.providers']);
    expect(draftToPolicy({ ...base, minAmount: '500', maxAmount: '100' }).errors).toHaveProperty(['sharing.minAmount']);
    expect(draftToPolicy({ ...base, minAmount: 'abc' }).errors).toHaveProperty(['sharing.minAmount']);
  });

  it('describes hidden details', () => {
    const p = { ...OPEN_POLICY, fields: { ...OPEN_POLICY.fields, showBalance: false }, maxAmount: '5000.00' };
    expect(describePolicy(p)).toBe('up to 5,000.00 ETB · balance hidden');
  });
});
