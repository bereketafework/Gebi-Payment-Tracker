/**
 * Exact money helpers. Amounts travel as decimal strings with 2 fraction digits ("1500.00")
 * and are compared/added as integer cents (bigint). Never use floats for money.
 */

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/** "5,000.5" -> "5000.50"; HALF_UP rounding beyond 2 decimals; invalid/negative -> null. */
export function normalizeMoney(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).replace(/[,\s]/g, '').trim();
  const m = DECIMAL.exec(cleaned);
  if (!m) return null;
  return fromCents(toCentsParts(m[1], m[2] ?? ''));
}

function toCentsParts(intPart: string, frac: string): bigint {
  const base = BigInt(intPart) * 100n + BigInt((frac + '00').slice(0, 2));
  const roundDigit = frac.length > 2 ? Number(frac[2]) : 0;
  return roundDigit >= 5 ? base + 1n : base;
}

export function toCents(amount: string): bigint {
  const n = normalizeMoney(amount);
  if (n === null) throw new Error(`Invalid money value: ${amount}`);
  const [i, f] = n.split('.');
  return BigInt(i) * 100n + BigInt(f);
}

export function fromCents(cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const i = abs / 100n;
  const f = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${i.toString()}.${f}`;
}

export function compareMoney(a: string, b: string): number {
  const d = toCents(a) - toCents(b);
  return d === 0n ? 0 : d > 0n ? 1 : -1;
}

export function withinTolerance(a: string, b: string, tolerance: string): boolean {
  const d = toCents(a) - toCents(b);
  const abs = d < 0n ? -d : d;
  return abs <= toCents(tolerance);
}

/** "1500.00" -> "1,500.00" */
export function formatMoney(amount: string): string {
  const n = normalizeMoney(amount) ?? amount;
  const [i, f] = n.split('.');
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${f ?? '00'}`;
}
