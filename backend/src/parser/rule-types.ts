/** Types for the shared rule bundle (rules/README.md, schema v3). */

export interface RegexSpec {
  source: string;
  flags?: string;
  kind?: string;
}

export interface CurrencyRegexSpec {
  source?: string;
  pattern?: string;
  flags?: string;
}

export type Direction = 'CREDIT' | 'DEBIT';
export type ParseFlag = 'SPOOF_SUSPECT' | 'UNKNOWN_FORMAT';

export interface PatternRule {
  id?: string;
  type?: string;
  direction: Direction;
  identifier: RegexSpec;
  amount: RegexSpec;
  counterparty?: RegexSpec | null;
  counterpartyAccount?: RegexSpec | null;
  accountSuffix?: RegexSpec | null;
  balance?: RegexSpec | null;
  reference?: RegexSpec | null;
  receiptUrl?: RegexSpec | null;
  reason?: RegexSpec | null;
  fee?: RegexSpec | null;
  currency?: string;
  currencyRegex?: CurrencyRegexSpec | null;
}

export interface ProviderRule {
  key: string;
  displayName: string;
  shortName?: string;
  type?: 'bank' | 'wallet' | 'mfi';
  addresses: string[];
  bodyHints?: string[];
  verifier?: string | null;
  patterns?: PatternRule[];
}

export interface FallbackRule {
  amount?: RegexSpec | null;
  balance?: RegexSpec | null;
  incoming?: RegexSpec | null;
  outgoing?: RegexSpec | null;
  counterpartyIncoming?: RegexSpec | null;
  counterpartyOutgoing?: RegexSpec | null;
  reference?: RegexSpec | null;
  exclude?: RegexSpec | null;
}

export interface RuleBundle {
  schemaVersion?: number;
  patternVersion: number;
  minAppVersion?: number;
  otpExcludePatterns?: RegexSpec[];
  peripheralAddresses?: string[];
  personalSenderPattern?: string;
  spoofBodyPattern?: RegexSpec | null;
  fallback?: FallbackRule;
  providers: ProviderRule[];
}

export interface ParsedSms {
  providerKey: string;
  providerName: string;
  patternId: string | null;
  type: string;
  direction: Direction;
  /** Decimal string, 2 fraction digits. */
  amount: string;
  currency: string;
  counterparty: string | null;
  counterpartyAccount: string | null;
  accountSuffix: string | null;
  balance: string | null;
  reference: string | null;
  receiptUrl: string | null;
  reason: string | null;
  fee: string | null;
  matchedBy: 'PATTERN' | 'FALLBACK';
  flags: ParseFlag[];
  rawSender: string;
  rawBody: string;
}

export interface CompiledPattern {
  rule: PatternRule;
  identifier: RegExp;
  amount: RegExp;
  counterparty: RegExp | null;
  counterpartyAccount: RegExp | null;
  accountSuffix: RegExp | null;
  balance: RegExp | null;
  reference: RegExp | null;
  receiptUrl: RegExp | null;
  reason: RegExp | null;
  fee: RegExp | null;
  currencyRegex: RegExp | null;
}

export interface CompiledProvider {
  rule: ProviderRule;
  exact: Array<(raw: string, norm: string) => boolean>;
  fuzzy: Array<(raw: string, norm: string) => boolean>;
  hints: RegExp[];
  patterns: CompiledPattern[];
}

export interface CompiledFallback {
  amount: RegExp | null;
  balance: RegExp | null;
  incoming: RegExp | null;
  outgoing: RegExp | null;
  counterpartyIncoming: RegExp | null;
  counterpartyOutgoing: RegExp | null;
  reference: RegExp | null;
  exclude: RegExp | null;
}
