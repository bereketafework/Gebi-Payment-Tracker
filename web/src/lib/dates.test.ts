import { describe, expect, it } from 'vitest';
import { addisDayKey, dateInputToIso, formatDate, formatDayKey, formatTime, relativeTime, startOfAddisDay } from './dates';

describe('dates (Africa/Addis_Ababa)', () => {
  it('shifts UTC instants into EAT', () => {
    expect(formatTime('2026-12-10T21:30:00.000Z')).toBe('00:30');
    expect(addisDayKey('2026-12-10T21:30:00.000Z')).toBe('2026-12-11');
  });

  it('computes the start of the Addis day', () => {
    expect(startOfAddisDay(new Date('2026-12-10T05:00:00.000Z'))).toBe('2026-12-09T21:00:00.000Z');
    expect(startOfAddisDay(new Date('2026-12-10T22:00:00.000Z'))).toBe('2026-12-10T21:00:00.000Z');
    expect(startOfAddisDay(new Date('2026-12-10T05:00:00.000Z'), -6)).toBe('2026-12-03T21:00:00.000Z');
  });

  it('renders the Ethiopian calendar', () => {
    expect(formatDate('2026-12-10T08:00:00.000Z', 'ethiopian')).toBe('Tahsas 1, 2019 E.C.');
    expect(formatDayKey('2026-12-10', 'ethiopian')).toBe('Tah 1');
    expect(formatDayKey('2026-12-10')).toBe('10 Dec');
  });

  it('converts date inputs', () => {
    expect(dateInputToIso('2026-12-10')).toBe('2026-12-09T21:00:00.000Z');
    expect(dateInputToIso('2026-12-10', true)).toBe('2026-12-10T20:59:59.999Z');
    expect(dateInputToIso('nope')).toBeUndefined();
  });

  it('formats relative time', () => {
    const now = new Date('2026-12-10T10:00:00.000Z');
    expect(relativeTime('2026-12-10T09:59:50.000Z', now)).toBe('just now');
    expect(relativeTime('2026-12-10T09:30:00.000Z', now)).toBe('30 min ago');
    expect(relativeTime(null, now)).toBe('never');
  });
});
