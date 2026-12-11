import { formatEthiopianDate, gregorianToEthiopian } from './ethiopian-calendar';

export const ADDIS_TZ = 'Africa/Addis_Ababa';
/** East Africa Time has no DST: always UTC+3. */
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

export type CalendarMode = 'gregorian' | 'ethiopian';

interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** Calendar parts of an instant as seen in Addis Ababa. */
export function addisParts(input: string | Date): DateParts {
  const d = typeof input === 'string' ? new Date(input) : input;
  const shifted = new Date(d.getTime() + EAT_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Start of the given Addis Ababa calendar day as an ISO UTC string. */
export function startOfAddisDay(input: Date = new Date(), offsetDays = 0): string {
  const p = addisParts(input);
  const utcMidnight = Date.UTC(p.year, p.month - 1, p.day + offsetDays) - EAT_OFFSET_MS;
  return new Date(utcMidnight).toISOString();
}

/** YYYY-MM-DD key of the Addis Ababa day of an instant. */
export function addisDayKey(input: string | Date): string {
  const p = addisParts(input);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function formatTime(input: string | Date): string {
  const p = addisParts(input);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

export function formatDate(input: string | Date, mode: CalendarMode = 'gregorian', locale: 'en' | 'am' = 'en'): string {
  const p = addisParts(input);
  if (mode === 'ethiopian') {
    return formatEthiopianDate(gregorianToEthiopian(p.year, p.month, p.day), locale);
  }
  return new Intl.DateTimeFormat(locale === 'am' ? 'am-ET' : 'en-GB', {
    timeZone: ADDIS_TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(typeof input === 'string' ? new Date(input) : input);
}

export function formatDateTime(input: string | Date | null | undefined, mode: CalendarMode = 'gregorian', locale: 'en' | 'am' = 'en'): string {
  if (!input) return '—';
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '—';
  return `${formatDate(d, mode, locale)} · ${formatTime(d)}`;
}

/** Short day label for chart axes, e.g. "10 Dec" or "Tah 1". */
export function formatDayKey(dayKey: string, mode: CalendarMode = 'gregorian'): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  if (mode === 'ethiopian') {
    const et = gregorianToEthiopian(y, m, d);
    return formatEthiopianDate(et).replace(/, \d+ E\.C\.$/, '').replace(/^(\w{3})\w*/, '$1');
  }
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${months[m - 1]}`;
}

export function relativeTime(input: string | null | undefined, now: Date = new Date()): string {
  if (!input) return 'never';
  const diffMs = now.getTime() - new Date(input).getTime();
  if (Number.isNaN(diffMs)) return '—';
  const s = Math.round(diffMs / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function minutesSince(input: string | null | undefined, now: Date = new Date()): number | null {
  if (!input) return null;
  const t = new Date(input).getTime();
  if (Number.isNaN(t)) return null;
  return (now.getTime() - t) / 60000;
}

/** "2026-12-10" (date input value, Addis day) -> ISO start / end instants. */
export function dateInputToIso(value: string, endOfDay = false): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [y, m, d] = value.split('-').map(Number);
  const start = Date.UTC(y, m - 1, d) - EAT_OFFSET_MS;
  return new Date(endOfDay ? start + 24 * 3600 * 1000 - 1 : start).toISOString();
}

/** "in 25 min", "in 2 h", or "expired" for a future instant. */
export function timeUntil(input: string | null | undefined, now: Date = new Date()): string {
  if (!input) return '—';
  const ms = new Date(input).getTime() - now.getTime();
  if (Number.isNaN(ms)) return '—';
  if (ms <= 0) return 'expired';
  const m = Math.ceil(ms / 60000);
  if (m < 60) return `in ${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `in ${h} h` : `in ${Math.round(h / 24)} days`;
}

/** Remaining mm:ss until an instant (for countdowns). */
export function countdown(input: string, now: number = Date.now()): string {
  const ms = Math.max(0, new Date(input).getTime() - now);
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
