export interface VerifyInput {
  provider?: string;
  reference?: string | null;
  receiptUrl?: string | null;
  qrData?: string | null;
  accountSuffix?: string | null;
  phoneNumber?: string | null;
  /**
   * Server-side only: more phone numbers that may key the receipt (wallet owner, other party, the
   * shop's wallet number). Tried after `phoneNumber`, in order. Never accepted from API clients.
   */
  phoneCandidates?: string[];
}

/** Normalized receipt fields extracted from a bank's official record. */
export interface ReceiptData {
  amount: string | null;
  currency: string;
  payerName: string | null;
  payerAccount: string | null;
  receiverName: string | null;
  receiverAccount: string | null;
  date: Date | null;
  reason: string | null;
  reference: string | null;
  status: string | null;
}

export type FetchOutcome = 'FOUND' | 'NOT_FOUND' | 'UNREACHABLE' | 'UNSUPPORTED' | 'ERROR';

export interface AdapterResult {
  outcome: FetchOutcome;
  data?: ReceiptData;
  sourceUrl?: string;
  receiptSha256?: string;
  error?: string;
}

export interface ProviderInfo {
  id: string;
  name: string;
  type: 'bank' | 'wallet' | 'mfi' | 'remote';
  status: 'WORKING' | 'BETA' | 'GEO_RESTRICTED' | 'DISABLED';
  requiresAccount: boolean;
  accountDigits?: number;
  requiresPhone?: boolean;
  inputHint: string;
}

export interface RequestPlan {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  /** Some bank hosts serve broken TLS chains; per-provider default, admin-overridable. */
  tls?: 'strict' | 'insecure';
  expect: 'html' | 'pdf' | 'json' | 'auto';
}

export interface HttpResponse {
  status: number;
  contentType: string;
  body: Buffer;
  url: string;
}

export interface ParsedDocument {
  /** Normalized label → value pairs (labels lowercase, alnum only). */
  pairs: Array<[string, string]>;
  /** Whitespace-collapsed full text. */
  text: string;
  json: unknown;
}

export const emptyReceipt = (): ReceiptData => ({
  amount: null,
  currency: 'ETB',
  payerName: null,
  payerAccount: null,
  receiverName: null,
  receiverAccount: null,
  date: null,
  reason: null,
  reference: null,
  status: null,
});
