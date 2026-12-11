/**
 * Gregorian <-> Ethiopian (Amete Mihret era) conversion via Julian Day Numbers.
 *
 * The Ethiopian year has 12 months of 30 days and a 13th month (Pagume) of 5 days, or 6 in the
 * year before a Gregorian leap year (Ethiopian year % 4 === 3).
 */

/** JDN of 1 Meskerem 1 (Amete Mihret) minus one day, as used by the standard algorithm. */
const ETHIOPIAN_EPOCH_JDN = 1723856;

export interface EthiopianDate {
  year: number;
  month: number; // 1..13
  day: number; // 1..30 (1..5/6 for Pagume)
}

export const ETHIOPIAN_MONTHS_EN = [
  'Meskerem',
  'Tikimt',
  'Hidar',
  'Tahsas',
  'Tir',
  'Yekatit',
  'Megabit',
  'Miyazya',
  'Ginbot',
  'Sene',
  'Hamle',
  'Nehase',
  'Pagume',
] as const;

export const ETHIOPIAN_MONTHS_AM = [
  'መስከረም',
  'ጥቅምት',
  'ኅዳር',
  'ታኅሣሥ',
  'ጥር',
  'የካቲት',
  'መጋቢት',
  'ሚያዝያ',
  'ግንቦት',
  'ሰኔ',
  'ሐምሌ',
  'ነሐሴ',
  'ጳጉሜን',
] as const;

const floorDiv = (a: number, b: number): number => Math.floor(a / b);
const mod = (a: number, b: number): number => ((a % b) + b) % b;

/** Gregorian (proleptic) calendar date to Julian Day Number. month is 1..12. */
export function gregorianToJdn(year: number, month: number, day: number): number {
  const a = floorDiv(14 - month, 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    floorDiv(153 * m + 2, 5) +
    365 * y +
    floorDiv(y, 4) -
    floorDiv(y, 100) +
    floorDiv(y, 400) -
    32045
  );
}

export function jdnToGregorian(jdn: number): { year: number; month: number; day: number } {
  const a = jdn + 32044;
  const b = floorDiv(4 * a + 3, 146097);
  const c = a - floorDiv(146097 * b, 4);
  const d = floorDiv(4 * c + 3, 1461);
  const e = c - floorDiv(1461 * d, 4);
  const m = floorDiv(5 * e + 2, 153);
  return {
    day: e - floorDiv(153 * m + 2, 5) + 1,
    month: m + 3 - 12 * floorDiv(m, 10),
    year: 100 * b + d - 4800 + floorDiv(m, 10),
  };
}

export function jdnToEthiopian(jdn: number): EthiopianDate {
  const r = mod(jdn - ETHIOPIAN_EPOCH_JDN, 1461);
  const n = mod(r, 365) + 365 * floorDiv(r, 1460);
  const year = 4 * floorDiv(jdn - ETHIOPIAN_EPOCH_JDN, 1461) + floorDiv(r, 365) - floorDiv(r, 1460);
  return { year, month: floorDiv(n, 30) + 1, day: mod(n, 30) + 1 };
}

export function ethiopianToJdn(year: number, month: number, day: number): number {
  return ETHIOPIAN_EPOCH_JDN + 365 + 365 * (year - 1) + floorDiv(year, 4) + 30 * month + day - 31;
}

export function gregorianToEthiopian(year: number, month: number, day: number): EthiopianDate {
  return jdnToEthiopian(gregorianToJdn(year, month, day));
}

export function ethiopianToGregorian(year: number, month: number, day: number) {
  return jdnToGregorian(ethiopianToJdn(year, month, day));
}

export function isEthiopianLeapYear(year: number): boolean {
  return mod(year, 4) === 3;
}

export function formatEthiopianDate(date: EthiopianDate, locale: 'en' | 'am' = 'en'): string {
  const names = locale === 'am' ? ETHIOPIAN_MONTHS_AM : ETHIOPIAN_MONTHS_EN;
  const monthName = names[date.month - 1] ?? String(date.month);
  return locale === 'am'
    ? `${monthName} ${date.day} ቀን ${date.year} ዓ.ም`
    : `${monthName} ${date.day}, ${date.year} E.C.`;
}
