/**
 * Money helpers. The API sends money as decimal strings ("1500.00"); all arithmetic here is done
 * on integer cents (BigInt) so we never introduce floating point errors.
 */
import type { Direction } from './api/types';

const STRICT_RE = /^(-)?(\d+)(?:\.(\d{1,2}))?$/;

/** Parses a canonical decimal string ("1500", "1500.5", "-3.25") to integer cents. Throws on invalid input. */
export function toCents(value: string): bigint {
  const m = STRICT_RE.exec(value.trim());
  if (!m) throw new Error(`Invalid money value: ${value}`);
  const [, neg, whole, frac = ''] = m;
  const cents = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0') || '0');
  return neg ? -cents : cents;
}

/** Safe variant of {@link toCents}. */
export function tryCents(value: string | null | undefined): bigint | null {
  if (value === null || value === undefined) return null;
  try {
    return toCents(value);
  } catch {
    return null;
  }
}

/** Integer cents to canonical decimal string with 2 fraction digits. */
export function fromCents(cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${whole.toString()}.${frac}`;
}

/** Normalizes a decimal string to 2 fraction digits ("1500" -> "1500.00"). */
export function normalizeMoney(value: string): string {
  return fromCents(toCents(value));
}

/**
 * Parses free user input ("1,500", " 1500.5 ", "ETB 2,000") into a canonical, non-negative amount.
 * Returns null when the input is not a valid amount with at most 2 decimals.
 */
export function parseMoneyInput(input: string): string | null {
  const cleaned = input
    .replace(/(?:ETB|Birr|Br\.?)/gi, '')
    .replace(/[,\s]/g, '') // \s includes NBSP / narrow NBSP
    .trim();
  if (!cleaned) return null;
  if (!/^\d+(?:\.\d{0,2})?$/.test(cleaned)) return null;
  const canonical = cleaned.endsWith('.') ? cleaned.slice(0, -1) : cleaned;
  return normalizeMoney(canonical);
}

export function addMoney(a: string, b: string): string {
  return fromCents(toCents(a) + toCents(b));
}

export function subtractMoney(a: string, b: string): string {
  return fromCents(toCents(a) - toCents(b));
}

export function sumMoney(values: readonly string[]): string {
  return fromCents(values.reduce((acc, v) => acc + toCents(v), 0n));
}

export function compareMoney(a: string, b: string): -1 | 0 | 1 {
  const x = toCents(a);
  const y = toCents(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** |a - b| <= tolerance */
export function withinTolerance(a: string, b: string, tolerance: string): boolean {
  const diff = toCents(a) - toCents(b);
  const abs = diff < 0n ? -diff : diff;
  return abs <= toCents(tolerance);
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export interface FormatMoneyOptions {
  currency?: string | null;
  /** Prefix "+" for credit and "−" for debit. */
  direction?: Direction;
  /** Show a leading "+" for positive values even without a direction. */
  forceSign?: boolean;
}

/** "1500.5" -> "1,500.50"; with { currency: "ETB", direction: "CREDIT" } -> "+1,500.50 ETB". */
export function formatMoney(value: string | null | undefined, opts: FormatMoneyOptions = {}): string {
  if (value === null || value === undefined || value === '') return '—';
  const cents = tryCents(value);
  if (cents === null) return value;
  const canonical = fromCents(cents < 0n ? -cents : cents);
  const [whole, frac] = canonical.split('.');
  let out = `${groupThousands(whole)}.${frac}`;
  let sign = cents < 0n ? '−' : '';
  if (opts.direction === 'CREDIT') sign = '+';
  else if (opts.direction === 'DEBIT') sign = '−';
  else if (opts.forceSign && cents > 0n) sign = '+';
  out = sign + out;
  if (opts.currency) out += ` ${opts.currency}`;
  return out;
}

/** Compact form for chart axes and stat tiles: 950 -> "950", 12_900 -> "12.9K", 4_200_000 -> "4.2M". */
export function compactMoney(value: string): string {
  const cents = tryCents(value);
  if (cents === null) return value;
  const neg = cents < 0n;
  const whole = (neg ? -cents : cents) / 100n;
  const units: [bigint, string][] = [
    [1_000_000_000n, 'B'],
    [1_000_000n, 'M'],
    [1_000n, 'K'],
  ];
  for (const [size, suffix] of units) {
    if (whole >= size) {
      // one decimal, truncated (never rounds up past the true value)
      const tenths = (whole * 10n) / size;
      const int = tenths / 10n;
      const dec = tenths % 10n;
      const body = dec === 0n || int >= 100n ? `${int}` : `${int}.${dec}`;
      return `${neg ? '−' : ''}${body}${suffix}`;
    }
  }
  return `${neg ? '−' : ''}${groupThousands(whole.toString())}`;
}

/**
 * Converts to a JS number ONLY for drawing geometry (bar heights). Never use for arithmetic.
 */
export function moneyToNumberForGeometry(value: string | null | undefined): number {
  const cents = tryCents(value);
  return cents === null ? 0 : Number(cents) / 100;
}
