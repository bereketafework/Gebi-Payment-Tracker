import { describe, expect, it } from 'vitest';
import {
  ethiopianToGregorian,
  formatEthiopianDate,
  gregorianToEthiopian,
  gregorianToJdn,
  isEthiopianLeapYear,
  jdnToGregorian,
} from './ethiopian-calendar';

describe('ethiopian calendar', () => {
  it('computes Julian Day Numbers', () => {
    expect(gregorianToJdn(2000, 1, 1)).toBe(2451545);
    expect(jdnToGregorian(2451545)).toEqual({ year: 2000, month: 1, day: 1 });
  });

  it('maps Ethiopian New Year (Enkutatash)', () => {
    // Year after an Ethiopian leap year (2015 % 4 === 3) starts on 12 September.
    expect(gregorianToEthiopian(2023, 9, 12)).toEqual({ year: 2016, month: 1, day: 1 });
    expect(gregorianToEthiopian(2024, 9, 11)).toEqual({ year: 2017, month: 1, day: 1 });
    expect(gregorianToEthiopian(2026, 9, 11)).toEqual({ year: 2019, month: 1, day: 1 });
  });

  it('maps Pagume including the 6th day in leap years', () => {
    expect(gregorianToEthiopian(2023, 9, 11)).toEqual({ year: 2015, month: 13, day: 6 });
    expect(gregorianToEthiopian(2024, 9, 10)).toEqual({ year: 2016, month: 13, day: 5 });
    expect(isEthiopianLeapYear(2015)).toBe(true);
    expect(isEthiopianLeapYear(2016)).toBe(false);
  });

  it('maps known holidays', () => {
    // Genna (Ethiopian Christmas): Tahsas 29 = 7 January
    expect(gregorianToEthiopian(2025, 1, 7)).toEqual({ year: 2017, month: 4, day: 29 });
    // Timket (Epiphany): Tir 11 = 19 January
    expect(gregorianToEthiopian(2025, 1, 19)).toEqual({ year: 2017, month: 5, day: 11 });
    // 10 December 2026
    expect(gregorianToEthiopian(2026, 12, 10)).toEqual({ year: 2019, month: 4, day: 1 });
  });

  it('round-trips across several years', () => {
    for (let y = 1990; y <= 2035; y += 1) {
      for (const [m, d] of [
        [1, 1],
        [2, 28],
        [3, 1],
        [9, 10],
        [9, 11],
        [9, 12],
        [12, 31],
      ]) {
        const et = gregorianToEthiopian(y, m, d);
        expect(ethiopianToGregorian(et.year, et.month, et.day)).toEqual({ year: y, month: m, day: d });
      }
    }
  });

  it('formats in English and Amharic', () => {
    expect(formatEthiopianDate({ year: 2017, month: 1, day: 1 })).toBe('Meskerem 1, 2017 E.C.');
    expect(formatEthiopianDate({ year: 2017, month: 4, day: 29 }, 'am')).toBe('ታኅሣሥ 29 ቀን 2017 ዓ.ም');
  });
});
