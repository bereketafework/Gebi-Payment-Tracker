import { describe, expect, it } from 'vitest';
import {
  addMoney,
  compactMoney,
  compareMoney,
  formatMoney,
  fromCents,
  normalizeMoney,
  parseMoneyInput,
  sumMoney,
  toCents,
  withinTolerance,
} from './money';

describe('money', () => {
  it('converts decimal strings to cents and back without float error', () => {
    expect(toCents('1500.00')).toBe(150000n);
    expect(toCents('0.1')).toBe(10n);
    expect(toCents('-3.25')).toBe(-325n);
    expect(fromCents(150050n)).toBe('1500.50');
    expect(fromCents(-5n)).toBe('-0.05');
    expect(addMoney('0.10', '0.20')).toBe('0.30');
    expect(sumMoney(['0.10', '0.20', '1000000.01'])).toBe('1000000.31');
  });

  it('rejects malformed values', () => {
    expect(() => toCents('1,500')).toThrow();
    expect(() => toCents('1.234')).toThrow();
    expect(() => toCents('abc')).toThrow();
  });

  it('normalizes', () => {
    expect(normalizeMoney('7')).toBe('7.00');
    expect(normalizeMoney('7.5')).toBe('7.50');
  });

  it('parses user input', () => {
    expect(parseMoneyInput('1,500')).toBe('1500.00');
    expect(parseMoneyInput(' 1500.5 ')).toBe('1500.50');
    expect(parseMoneyInput('ETB 2,000.25')).toBe('2000.25');
    expect(parseMoneyInput('12.')).toBe('12.00');
    expect(parseMoneyInput('-5')).toBeNull();
    expect(parseMoneyInput('1.234')).toBeNull();
    expect(parseMoneyInput('')).toBeNull();
    expect(parseMoneyInput('abc')).toBeNull();
  });

  it('formats with grouping, sign and currency', () => {
    expect(formatMoney('1500')).toBe('1,500.00');
    expect(formatMoney('1234567.8', { currency: 'ETB' })).toBe('1,234,567.80 ETB');
    expect(formatMoney('1500.00', { direction: 'CREDIT', currency: 'ETB' })).toBe('+1,500.00 ETB');
    expect(formatMoney('300.00', { direction: 'DEBIT' })).toBe('−300.00');
    expect(formatMoney('-42.10')).toBe('−42.10');
    expect(formatMoney(null)).toBe('—');
    expect(formatMoney('garbage')).toBe('garbage');
  });

  it('compacts for axes', () => {
    expect(compactMoney('950.00')).toBe('950');
    expect(compactMoney('1284.00')).toBe('1.2K');
    expect(compactMoney('12900.00')).toBe('12.9K');
    expect(compactMoney('4200000.00')).toBe('4.2M');
    expect(compactMoney('250000.00')).toBe('250K');
  });

  it('compares and applies tolerance', () => {
    expect(compareMoney('10.00', '9.99')).toBe(1);
    expect(compareMoney('9.99', '10')).toBe(-1);
    expect(compareMoney('10', '10.00')).toBe(0);
    expect(withinTolerance('1500.00', '1499.50', '0.50')).toBe(true);
    expect(withinTolerance('1500.00', '1499.49', '0.50')).toBe(false);
  });
});
