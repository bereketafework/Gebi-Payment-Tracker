import { describe, expect, it } from 'vitest';
import { columnPath, niceTicks, tickFormatter } from './chart-utils';

describe('chart utils', () => {
  it('builds nice ticks covering the max', () => {
    expect(niceTicks(9_200)).toEqual([0, 2500, 5000, 7500, 10000]);
    expect(niceTicks(37)).toEqual([0, 10, 20, 30, 40]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });

  it('formats ticks in full under 10,000 and compact above', () => {
    expect(tickFormatter([0, 2500, 5000])(2500)).toBe('2,500');
    const f = tickFormatter([0, 10000, 20000]);
    expect(f(0)).toBe('0');
    expect(f(20000)).toBe('20K');
    expect(tickFormatter([0, 2_500_000])(2_500_000)).toBe('2.5M');
  });

  it('returns an empty path for zero-height columns', () => {
    expect(columnPath(0, 0, 20, 0)).toBe('');
    expect(columnPath(0, 0, 20, 50)).toMatch(/^M0,50/);
  });
});
