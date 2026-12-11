import { describe, expect, it } from 'vitest';
import { normalizeStats } from './stats';

describe('normalizeStats', () => {
  it('merges per-direction provider rows (backend shape) into one row per provider', () => {
    const s = normalizeStats({
      totals: { credit: '1500.50', debit: '200.00', count: 3 },
      byProvider: [
        { provider: 'cbe', direction: 'CREDIT', amount: '1000.25', count: 1 },
        { provider: 'cbe', direction: 'DEBIT', amount: '200.00', count: 1 },
        { provider: 'telebirr', direction: 'CREDIT', amount: '500.25', count: 1 },
      ],
      byDay: [{ date: '2026-12-10', credit: '1500.50', debit: '200.00', count: 3 }],
      verification: { VERIFIED: 2, PENDING: 1 },
    });
    expect(s.byProvider).toEqual([
      { provider: 'cbe', credit: '1000.25', debit: '200.00', count: 2 },
      { provider: 'telebirr', credit: '500.25', debit: '0.00', count: 1 },
    ]);
    expect(s.totals).toEqual({ credit: '1500.50', debit: '200.00', count: 3 });
    expect(s.verification.VERIFIED).toBe(2);
  });

  it('passes through the per-provider shape and fills missing sections', () => {
    const s = normalizeStats({ byProvider: [{ provider: 'boa', providerName: 'Bank of Abyssinia', credit: '10.00', debit: '0.00', count: 1 }] });
    expect(s.byProvider[0]).toEqual({ provider: 'boa', providerName: 'Bank of Abyssinia', credit: '10.00', debit: '0.00', count: 1 });
    expect(s.totals).toEqual({ credit: '0.00', debit: '0.00', count: 0 });
    expect(s.byDay).toEqual([]);
  });

  it('never produces NaN from bad money strings', () => {
    const s = normalizeStats({ byProvider: [{ provider: 'x', direction: 'CREDIT', amount: 'abc', count: 1 }] });
    expect(s.byProvider[0].credit).toBe('0.00');
  });
});
