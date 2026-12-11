/**
 * Client-side sanity checks for the parser rule bundle (rules/README.md, schema v3) before an admin
 * publishes it. The server still validates against the golden fixtures; this catches the common
 * mistakes (bad JSON, missing amount regex, duplicate ids, regexes that do not compile) early.
 */
import { TX_TYPES } from './api/types';

export interface BundleIssue {
  path: string;
  message: string;
}

export interface BundleCheck {
  errors: BundleIssue[];
  warnings: BundleIssue[];
  providerCount: number;
  patternCount: number;
}

const REGEX_FIELDS = [
  'identifier',
  'amount',
  'counterparty',
  'counterpartyAccount',
  'accountSuffix',
  'balance',
  'reference',
  'receiptUrl',
  'reason',
  'fee',
  'currencyRegex',
] as const;

const FALLBACK_FIELDS = ['amount', 'balance', 'incoming', 'outgoing', 'counterpartyIncoming', 'counterpartyOutgoing', 'reference', 'exclude'] as const;
const PROVIDER_TYPES = ['bank', 'wallet', 'mfi'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parses JSON and reports the 1-based line/column of a syntax error when the engine exposes a position. */
export function parseJsonWithPosition(text: string): { value?: unknown; error?: string } {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch (e) {
    const msg = (e as Error).message;
    const m = /position (\d+)/.exec(msg);
    if (m) {
      const pos = Number(m[1]);
      const before = text.slice(0, pos);
      const line = before.split('\n').length;
      const col = pos - before.lastIndexOf('\n');
      return { error: `Invalid JSON at line ${line}, column ${col}: ${msg}` };
    }
    return { error: `Invalid JSON: ${msg}` };
  }
}

function checkRegexSpec(spec: unknown, path: string, out: BundleCheck, required = false): void {
  if (spec === undefined || spec === null) {
    if (required) out.errors.push({ path, message: 'is required' });
    return;
  }
  if (!isObject(spec) || typeof spec.source !== 'string') {
    out.errors.push({ path, message: 'must be { "source": "<regex>", "flags"?: "ims" }' });
    return;
  }
  const flags = spec.flags === undefined ? '' : spec.flags;
  if (typeof flags !== 'string' || !/^[ims]*$/.test(flags)) {
    out.errors.push({ path: `${path}.flags`, message: 'only the flags i, m and s are portable to the Android engine' });
    return;
  }
  if (!spec.source) {
    out.errors.push({ path: `${path}.source`, message: 'must not be empty' });
    return;
  }
  try {
    new RegExp(spec.source, flags);
  } catch (e) {
    out.errors.push({ path: `${path}.source`, message: `does not compile: ${(e as Error).message}` });
    return;
  }
  if (/\(\?<[a-zA-Z]/.test(spec.source)) {
    out.warnings.push({ path: `${path}.source`, message: 'named groups are not used by the engines; the first non-empty group is taken' });
  }
}

export function validateRuleBundle(bundle: unknown): BundleCheck {
  const out: BundleCheck = { errors: [], warnings: [], providerCount: 0, patternCount: 0 };
  if (!isObject(bundle)) {
    out.errors.push({ path: '$', message: 'the bundle must be a JSON object' });
    return out;
  }
  if (bundle.schemaVersion !== 3) {
    out.warnings.push({ path: 'schemaVersion', message: `expected 3, got ${JSON.stringify(bundle.schemaVersion)}` });
  }
  for (const key of ['patternVersion', 'minAppVersion'] as const) {
    const v = bundle[key];
    if (v !== undefined && (typeof v !== 'number' || !Number.isInteger(v) || v < 0)) {
      out.errors.push({ path: key, message: 'must be a non-negative integer' });
    }
  }
  if (bundle.otpExcludePatterns !== undefined) {
    if (!Array.isArray(bundle.otpExcludePatterns)) out.errors.push({ path: 'otpExcludePatterns', message: 'must be an array' });
    else bundle.otpExcludePatterns.forEach((s, i) => checkRegexSpec(s, `otpExcludePatterns[${i}]`, out, true));
  }
  if (bundle.peripheralAddresses !== undefined && (!Array.isArray(bundle.peripheralAddresses) || bundle.peripheralAddresses.some((a) => typeof a !== 'string'))) {
    out.errors.push({ path: 'peripheralAddresses', message: 'must be an array of strings' });
  }
  if (bundle.personalSenderPattern !== undefined) {
    if (typeof bundle.personalSenderPattern !== 'string') out.errors.push({ path: 'personalSenderPattern', message: 'must be a regex string' });
    else checkRegexSpec({ source: bundle.personalSenderPattern }, 'personalSenderPattern', out);
  }
  checkRegexSpec(bundle.spoofBodyPattern, 'spoofBodyPattern', out);
  if (bundle.fallback !== undefined) {
    if (!isObject(bundle.fallback)) out.errors.push({ path: 'fallback', message: 'must be an object' });
    else for (const f of FALLBACK_FIELDS) checkRegexSpec(bundle.fallback[f], `fallback.${f}`, out);
  }

  if (!Array.isArray(bundle.providers)) {
    out.errors.push({ path: 'providers', message: 'must be an array' });
    return out;
  }
  if (bundle.providers.length === 0) out.errors.push({ path: 'providers', message: 'must contain at least one provider' });

  const providerKeys = new Set<string>();
  const patternIds = new Set<string>();
  bundle.providers.forEach((p, pi) => {
    const pp = `providers[${pi}]`;
    if (!isObject(p)) {
      out.errors.push({ path: pp, message: 'must be an object' });
      return;
    }
    out.providerCount++;
    const key = typeof p.key === 'string' ? p.key : '';
    const label = key ? `${pp} (${key})` : pp;
    if (!/^[a-z0-9_]+$/.test(key)) out.errors.push({ path: `${label}.key`, message: 'must be a lowercase id like "cbe"' });
    else if (providerKeys.has(key)) out.errors.push({ path: `${label}.key`, message: 'duplicate provider key' });
    providerKeys.add(key);
    if (typeof p.displayName !== 'string' || !p.displayName) out.errors.push({ path: `${label}.displayName`, message: 'is required' });
    if (p.type !== undefined && !PROVIDER_TYPES.includes(p.type as string)) {
      out.errors.push({ path: `${label}.type`, message: `must be one of ${PROVIDER_TYPES.join(', ')}` });
    }
    if (!Array.isArray(p.addresses) || p.addresses.length === 0) {
      out.errors.push({ path: `${label}.addresses`, message: 'needs at least one sender address' });
    } else {
      p.addresses.forEach((a, ai) => {
        if (typeof a !== 'string' || !a) out.errors.push({ path: `${label}.addresses[${ai}]`, message: 'must be a non-empty string' });
        else if (a.startsWith('regex:')) checkRegexSpec({ source: a.slice(6), flags: 'i' }, `${label}.addresses[${ai}]`, out);
      });
    }
    if (!Array.isArray(p.patterns)) {
      out.errors.push({ path: `${label}.patterns`, message: 'must be an array' });
      return;
    }
    if (p.patterns.length === 0) out.warnings.push({ path: `${label}.patterns`, message: 'no patterns: messages from this sender only use the fallback parser' });
    p.patterns.forEach((r, ri) => {
      const rp = `${label}.patterns[${ri}]`;
      if (!isObject(r)) {
        out.errors.push({ path: rp, message: 'must be an object' });
        return;
      }
      out.patternCount++;
      if (typeof r.id !== 'string' || !r.id) out.errors.push({ path: `${rp}.id`, message: 'is required' });
      else if (patternIds.has(r.id)) out.errors.push({ path: `${rp}.id`, message: `duplicate pattern id "${r.id}"` });
      else patternIds.add(r.id);
      if (r.direction !== 'CREDIT' && r.direction !== 'DEBIT') out.errors.push({ path: `${rp}.direction`, message: 'must be CREDIT or DEBIT' });
      if (r.type !== undefined && !(TX_TYPES as readonly string[]).includes(r.type as string)) out.warnings.push({ path: `${rp}.type`, message: `unknown type "${String(r.type)}"` });
      for (const f of REGEX_FIELDS) checkRegexSpec(r[f], `${rp}.${f}`, out, f === 'identifier' || f === 'amount');
    });
  });
  return out;
}
