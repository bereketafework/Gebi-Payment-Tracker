/**
 * Gebi rule engine (TypeScript). MUST behave identically to the Kotlin engine in
 * android/app/src/main/java/et/gebi/app/parser/RuleEngine.kt — see rules/README.md.
 * Golden fixtures in rules/fixtures run against both engines in CI.
 */
import { normalizeMoney } from '../common/money.ts';
import type {
  CompiledFallback,
  CompiledPattern,
  CompiledProvider,
  ParsedSms,
  ParseFlag,
  ProviderRule,
  RegexSpec,
  RuleBundle,
} from './rule-types.ts';

// ---- Built-in constants (keep identical to the Kotlin engine) -------------------------------
const PRIMARY_CREDIT =
  /\b(?:has\s+been\s+credited|was\s+credited|is\s+credited|credited\s+(?:with|to)|deposited\s+(?:with|to|into)|you\s+have\s+received|credit\s+alert|deposit\s+of|cash\s+in)\b/i;
const PRIMARY_DEBIT =
  /\b(?:has\s+been\s+debited|was\s+debited|is\s+debited|debited\s+(?:with|from)|withdrawn\s+from|you\s+have\s+(?:transferred|paid|sent|bought|withdrawn)|debit\s+alert|withdrawal\s+of|cash\s+out)\b/i;
const ACTION_AMOUNT_REGEXES: RegExp[] = [
  /(?:credited|debited|received|transferred|deposited|withdrawn|paid|sent|bought|deducted|charged|credit|debit|amount|amt)\s*(?:with|of|by|for|is|:|=)?\s*(?:(?:an\s+)?amount\s+of\s+)?(?:ETB|USD|EUR|GBP|Birr|Br\.?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  /(?:ETB|USD|EUR|GBP|Birr|Br\.?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s+(?:has\s+been\s+|was\s+|is\s+)?(?:credited|debited|deposited|withdrawn|transferred|received|paid|sent|deducted)/i,
  /([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:ETB|USD|EUR|GBP|Birr|Br\.?)\s+(?:has\s+been\s+|was\s+|is\s+)?(?:credited|debited|deposited|withdrawn|transferred|received|paid|sent|deducted)/i,
  /(?:credited|debited|received|transferred|deposited|withdrawn|paid|sent)\s*(?:with|of|by)?\s*([0-9][0-9,]*\.[0-9]{2})\b/i,
  /(?:amount|amt)\s*(?:is|:|=)\s*(?:ETB|USD|EUR|GBP|Birr|Br\.?)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
];
const GENERIC_FEE =
  /(?:service\s+charge|service\s+fee|charge|fee|commission|vat)\s*(?:of|is|:)?\s*(?:ETB|Birr|Br\.?)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i;
const CURRENCY_DETECT = /\b(?:ETB|USD|EUR|GBP|Birr|Br\.?)\b/i;
const DEFAULT_PERSONAL_SENDER = '^(?:\\+?251|0)[79]\\d{8}$';
const URL_REFERENCE_PATTERNS: RegExp[] = [
  /[?&](?:id|trx|TID|trxNo|refNo)=([A-Za-z0-9-]{6,40})/,
  /\/receipt\/([A-Za-z0-9-]{6,40})/,
  /\/([A-Za-z0-9-]{6,40})\/?(?:[?#].*)?$/,
];

export interface ParseOptions {
  allowUnknownSenderFallback?: boolean;
}

export class RuleEngine {
  readonly patternVersion: number;
  readonly providers: ProviderRule[];
  private readonly compiledProviders: CompiledProvider[];
  private readonly fallback: CompiledFallback;
  private readonly otpExclusions: RegExp[];
  private readonly peripheral: Set<string>;
  private readonly personalSender: RegExp;
  private readonly spoofBody: RegExp | null;

  private readonly warn: (msg: string) => void;

  constructor(bundle: RuleBundle, warn: (msg: string) => void = () => undefined) {
    this.warn = warn;
    this.patternVersion = bundle.patternVersion ?? 1;
    this.providers = bundle.providers ?? [];
    this.otpExclusions = (bundle.otpExcludePatterns ?? [])
      .map((s) => this.compile(s))
      .filter((r): r is RegExp => r !== null);
    this.peripheral = new Set((bundle.peripheralAddresses ?? []).map(normalizeAddress));
    this.personalSender =
      this.compile({ source: bundle.personalSenderPattern ?? DEFAULT_PERSONAL_SENDER, flags: '' }) ??
      new RegExp(DEFAULT_PERSONAL_SENDER);
    this.spoofBody = bundle.spoofBodyPattern ? this.compile(bundle.spoofBodyPattern) : null;

    const fb = bundle.fallback ?? {};
    this.fallback = {
      amount: this.compileOpt(fb.amount),
      balance: this.compileOpt(fb.balance),
      incoming: this.compileOpt(fb.incoming),
      outgoing: this.compileOpt(fb.outgoing),
      counterpartyIncoming: this.compileOpt(fb.counterpartyIncoming),
      counterpartyOutgoing: this.compileOpt(fb.counterpartyOutgoing),
      reference: this.compileOpt(fb.reference),
      exclude: this.compileOpt(fb.exclude),
    };

    this.compiledProviders = this.providers.map((rule) => ({
      rule,
      exact: rule.addresses.map((a) => this.exactMatcher(a)),
      fuzzy: rule.addresses.map((a) => this.fuzzyMatcher(a)),
      hints: (rule.bodyHints ?? [])
        .map((h) => h.trim())
        .filter((h) => h.length > 0)
        .map((h) => new RegExp(`\\b${escapeRegExp(h)}\\b`, 'i')),
      patterns: (rule.patterns ?? []).flatMap((p): CompiledPattern[] => {
        const identifier = this.compile(p.identifier);
        const amount = this.compile(p.amount);
        if (!identifier || !amount) return [];
        return [
          {
            rule: p,
            identifier,
            amount,
            counterparty: this.compileOpt(p.counterparty),
            counterpartyAccount: this.compileOpt(p.counterpartyAccount),
            accountSuffix: this.compileOpt(p.accountSuffix),
            balance: this.compileOpt(p.balance),
            reference: this.compileOpt(p.reference),
            receiptUrl: this.compileOpt(p.receiptUrl),
            reason: this.compileOpt(p.reason),
            fee: this.compileOpt(p.fee),
            currencyRegex: p.currencyRegex
              ? this.compileOpt({
                  source: p.currencyRegex.pattern || p.currencyRegex.source || '',
                  flags: p.currencyRegex.flags,
                })
              : null,
          },
        ];
      }),
    }));
  }

  static fromJson(json: string, warn?: (msg: string) => void): RuleEngine {
    return new RuleEngine(JSON.parse(json) as RuleBundle, warn);
  }

  /** Is this sender a personal mobile number (never a legitimate bank sender id)? */
  isPersonalSender(sender: string): boolean {
    return this.personalSender.test(sender.trim());
  }

  findProviderRule(sender: string, body = ''): ProviderRule | null {
    const s = sender.trim();
    if (!s) return null;
    return this.findProvider(s, normalizeAddress(s), body)?.rule ?? null;
  }

  parse(sender: string, body: string, opts: ParseOptions = {}): ParsedSms | null {
    const b = body.trim();
    const s = sender.trim();
    if (!b || !s) return null;

    const norm = normalizeAddress(s);
    if (this.peripheral.has(norm)) return null;
    if (this.otpExclusions.some((r) => r.test(b))) return null;
    if (this.fallback.exclude?.test(b)) return null;

    const provider = this.findProvider(s, norm, b);
    if (provider) {
      for (const p of provider.patterns) {
        if (!p.identifier.test(b)) continue;
        const amount = extractAmount(p.amount, b);
        if (amount === null) continue;
        const receiptUrl = p.receiptUrl ? extractText(p.receiptUrl, b) : null;
        let reference = p.reference ? extractText(p.reference, b) : null;
        if (!reference && receiptUrl) reference = referenceFromUrl(receiptUrl);
        return {
          providerKey: provider.rule.key,
          providerName: provider.rule.displayName,
          patternId: p.rule.id ?? null,
          type: p.rule.type ?? 'TRANSFER',
          direction: p.rule.direction,
          amount,
          currency: this.extractCurrency(p, b),
          counterparty: p.counterparty ? cleanCounterparty(extractText(p.counterparty, b)) : null,
          counterpartyAccount: p.counterpartyAccount ? extractText(p.counterpartyAccount, b) : null,
          accountSuffix: p.accountSuffix ? extractText(p.accountSuffix, b) : null,
          balance: p.balance ? extractAmount(p.balance, b) : null,
          reference,
          receiptUrl,
          reason: p.reason ? extractText(p.reason, b) : null,
          fee: p.fee ? extractAmount(p.fee, b) : null,
          matchedBy: 'PATTERN',
          flags: [],
          rawSender: s,
          rawBody: b,
        };
      }
      return this.parseFallback(provider.rule.key, provider.rule.displayName, s, b, []);
    }

    // Spoof detection: bank-looking text from a personal mobile number.
    if (this.personalSender.test(s)) {
      const hinted = this.compiledProviders.find((cp) => cp.hints.some((h) => h.test(b)));
      if (hinted || this.spoofBody?.test(b)) {
        return this.parseFallback(
          hinted?.rule.key ?? 'custom',
          hinted?.rule.displayName ?? s,
          s,
          b,
          ['SPOOF_SUSPECT'],
        );
      }
    }

    if (opts.allowUnknownSenderFallback) {
      return this.parseFallback('custom', s, s, b, ['UNKNOWN_FORMAT']);
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------

  private parseFallback(
    providerKey: string,
    providerName: string,
    sender: string,
    body: string,
    flags: ParseFlag[],
  ): ParsedSms | null {
    const direction = this.resolveFallbackDirection(body);
    if (!direction) return null;

    const balanceMatch = this.fallback.balance ? this.fallback.balance.exec(body) : null;
    const balance = balanceMatch ? amountFromMatch(balanceMatch) : null;
    const masked = balanceMatch
      ? body.slice(0, balanceMatch.index) +
        ' '.repeat(balanceMatch[0].length) +
        body.slice(balanceMatch.index + balanceMatch[0].length)
      : body;

    let amount: string | null = null;
    for (const r of ACTION_AMOUNT_REGEXES) {
      amount = extractAmount(r, masked);
      if (amount !== null) break;
    }
    if (amount === null && this.fallback.amount) amount = extractAmount(this.fallback.amount, masked);
    if (amount === null) return null;

    const cpRegex = direction === 'CREDIT' ? this.fallback.counterpartyIncoming : this.fallback.counterpartyOutgoing;
    const reference = this.fallback.reference ? extractText(this.fallback.reference, body) : null;

    return {
      providerKey,
      providerName,
      patternId: null,
      type: 'FALLBACK',
      direction,
      amount,
      currency: detectCurrency(body),
      counterparty: cpRegex ? cleanCounterparty(extractText(cpRegex, body)) : null,
      counterpartyAccount: null,
      accountSuffix: null,
      balance,
      reference,
      receiptUrl: null,
      reason: null,
      fee: extractAmount(GENERIC_FEE, body),
      matchedBy: 'FALLBACK',
      flags,
      rawSender: sender,
      rawBody: body,
    };
  }

  private resolveFallbackDirection(body: string): 'CREDIT' | 'DEBIT' | null {
    const inc = this.fallback.incoming ? this.fallback.incoming.exec(body) : null;
    const out = this.fallback.outgoing ? this.fallback.outgoing.exec(body) : null;
    if (!inc && !out) return null;
    if (inc && !out) return 'CREDIT';
    if (out && !inc) return 'DEBIT';

    const pIn = PRIMARY_CREDIT.exec(body);
    const pOut = PRIMARY_DEBIT.exec(body);
    if (pIn && !pOut) return 'CREDIT';
    if (pOut && !pIn) return 'DEBIT';
    if (pIn && pOut) return pIn.index <= pOut.index ? 'CREDIT' : 'DEBIT';
    return inc!.index <= out!.index ? 'CREDIT' : 'DEBIT';
  }

  private findProvider(raw: string, norm: string, body: string): CompiledProvider | null {
    const exact = this.compiledProviders.find((p) => p.exact.some((m) => m(raw, norm)));
    if (exact) return exact;
    const fuzzy = this.compiledProviders.find((p) => p.fuzzy.some((m) => m(raw, norm)));
    if (fuzzy) return fuzzy;
    if (body && !this.personalSender.test(raw)) {
      return this.compiledProviders.find((p) => p.hints.some((h) => h.test(body))) ?? null;
    }
    return null;
  }

  private extractCurrency(p: CompiledPattern, body: string): string {
    if (!p.currencyRegex) return p.rule.currency ?? 'ETB';
    const raw = extractText(p.currencyRegex, body);
    if (!raw) return p.rule.currency ?? 'ETB';
    const up = raw.toUpperCase();
    return up === 'BR' || up === 'BR.' || up === 'BIRR' ? 'ETB' : up;
  }

  private exactMatcher(address: string): (raw: string, norm: string) => boolean {
    const t = address.trim();
    if (t.toLowerCase().startsWith('regex:')) {
      const r = this.compile({ source: t.slice(6).trim(), flags: 'i' });
      return (raw) => (r ? r.test(raw) : false);
    }
    const target = normalizeAddress(t);
    return (_raw, norm) => norm === target;
  }

  private fuzzyMatcher(address: string): (raw: string, norm: string) => boolean {
    const t = address.trim();
    if (t.toLowerCase().startsWith('regex:')) return () => false;
    const target = normalizeAddress(t);
    const word =
      target.length >= 2 && target.length <= 5 && !/^\d+$/.test(target)
        ? new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i')
        : null;
    return (raw, norm) => (target.length >= 4 && norm.includes(target)) || (word !== null && word.test(raw));
  }

  private compileOpt(spec: RegexSpec | null | undefined): RegExp | null {
    return spec ? this.compile(spec) : null;
  }

  private compile(spec: RegexSpec): RegExp | null {
    if (!spec.source || !spec.source.trim()) return null;
    try {
      return new RegExp(spec.source, toJsFlags(spec.flags ?? 'i'));
    } catch (e) {
      this.warn(`RuleEngine: skipping uncompilable regex '${spec.source}': ${(e as Error).message}`);
      return null;
    }
  }
}

// ---- helpers -------------------------------------------------------------------------------------

export function normalizeAddress(a: string): string {
  return a.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function toJsFlags(flags: string): string {
  let out = '';
  for (const ch of flags.toLowerCase()) {
    if ((ch === 'i' || ch === 'm' || ch === 's') && !out.includes(ch)) out += ch;
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
}

function firstGroupOrMatch(m: RegExpExecArray): string {
  for (let i = 1; i < m.length; i++) {
    const g = m[i];
    if (g !== undefined && g.trim() !== '') return g;
  }
  return m[0];
}

function extractText(r: RegExp, body: string): string | null {
  const m = r.exec(body);
  if (!m) return null;
  const v = firstGroupOrMatch(m).trim();
  return v.length > 0 ? v : null;
}

function amountFromMatch(m: RegExpExecArray): string | null {
  return normalizeMoney(firstGroupOrMatch(m));
}

function extractAmount(r: RegExp, body: string): string | null {
  const m = r.exec(body);
  return m ? amountFromMatch(m) : null;
}

function cleanCounterparty(v: string | null): string | null {
  if (!v) return null;
  const c = v
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:]+$/, '')
    .trim();
  return c.length > 0 ? c : null;
}

function detectCurrency(body: string): string {
  const m = CURRENCY_DETECT.exec(body);
  if (!m) return 'ETB';
  const up = m[0].toUpperCase();
  return up === 'USD' || up === 'EUR' || up === 'GBP' ? up : 'ETB';
}

export function referenceFromUrl(url: string): string | null {
  for (const r of URL_REFERENCE_PATTERNS) {
    const m = r.exec(url);
    if (m?.[1]) return m[1];
  }
  return null;
}
