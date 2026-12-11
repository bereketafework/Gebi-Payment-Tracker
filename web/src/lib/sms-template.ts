import { formatMoney } from './money';
import { addisParts } from './dates';
import type { TransactionView, VerificationStatus } from './api/types';

/** Default from docs/api-contract.md §3.4. */
export const DEFAULT_SMS_TEMPLATE =
  '{dirSign}{amount} {currency} {bank} {fromTo} {counterparty}. Ref {reference}. {verification}{balanceText}';

/** Placeholders defined in docs/api-contract.md §8 (server and capture phone render identically). */
export const SMS_PLACEHOLDERS: { key: string; description: string }[] = [
  { key: 'dirSign', description: '"+" for money in, "-" for money out' },
  { key: 'direction', description: '"IN" or "OUT"' },
  { key: 'amount', description: 'Amount with separators, e.g. 1,500.00' },
  { key: 'currency', description: 'Currency code (ETB)' },
  { key: 'bank', description: 'Short bank / wallet name' },
  { key: 'fromTo', description: '"from" (in) / "to" (out); empty when the counterparty is hidden' },
  { key: 'counterparty', description: 'Payer or payee name (if the rule allows it)' },
  { key: 'reference', description: 'Transaction reference, "-" when hidden' },
  { key: 'reason', description: 'Payment reason (if the rule allows it)' },
  { key: 'balance', description: 'Balance amount (only when the rule shows balance)' },
  { key: 'balanceText', description: '" Bal 23,500.75", or empty when hidden' },
  { key: 'fee', description: 'Fee amount (if the rule allows it)' },
  { key: 'time', description: 'dd/MM HH:mm in the shop timezone' },
  { key: 'verification', description: '"Verified. ", empty while pending, or "Check: <STATUS>. "' },
  { key: 'status', description: 'Raw verification status, e.g. VERIFIED' },
  { key: 'shop', description: 'Shop name' },
];

export interface TemplatePreviewInput {
  direction: TransactionView['direction'];
  amount: string;
  currency: string;
  bankShortName: string;
  counterparty: string | null;
  reference: string | null;
  reason: string | null;
  verificationStatus: VerificationStatus;
  balance: string | null;
  fee: string | null;
  occurredAt: string;
  shopName: string;
}

export const SAMPLE_TEMPLATE_INPUT: TemplatePreviewInput = {
  direction: 'CREDIT',
  amount: '1500.00',
  currency: 'ETB',
  bankShortName: 'CBE',
  counterparty: 'ABEBE KEBEDE',
  reference: 'FT24345ABCDE',
  reason: 'Payment for goods',
  verificationStatus: 'VERIFIED',
  balance: '23500.75',
  fee: null,
  occurredAt: '2026-12-10T08:15:00.000Z',
  shopName: 'Bole Mini Market',
};

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Renders an SMS template exactly as described in contract §8: hidden fields are null → empty,
 * unknown placeholders → empty, collapse whitespace, drop whitespace before "." / ",", trim.
 */
export function renderSmsTemplate(template: string, input: TemplatePreviewInput): string {
  const p = addisParts(input.occurredAt);
  const verification =
    input.verificationStatus === 'VERIFIED'
      ? 'Verified. '
      : input.verificationStatus === 'PENDING'
        ? ''
        : `Check: ${input.verificationStatus}. `;
  const values: Record<string, string> = {
    dirSign: input.direction === 'CREDIT' ? '+' : '-',
    direction: input.direction === 'CREDIT' ? 'IN' : 'OUT',
    amount: formatMoney(input.amount),
    currency: input.currency,
    bank: input.bankShortName,
    fromTo: input.counterparty ? (input.direction === 'CREDIT' ? 'from' : 'to') : '',
    counterparty: input.counterparty ?? '',
    reference: input.reference ?? '-',
    reason: input.reason ?? '',
    balance: input.balance ? formatMoney(input.balance) : '',
    balanceText: input.balance ? ` Bal ${formatMoney(input.balance)}` : '',
    fee: input.fee ? formatMoney(input.fee) : '',
    time: `${pad(p.day)}/${pad(p.month)} ${pad(p.hour)}:${pad(p.minute)}`,
    verification,
    status: input.verificationStatus,
    shop: input.shopName,
  };
  return template
    .replace(/\{(\w+)\}/g, (_whole, key: string) => values[key] ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,])/g, '$1')
    .trim();
}

const GSM7_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM7_EXT = '^{}\\[~]|€';

/** SMS segment estimate: GSM-7 (160/153) or UCS-2 (70/67, e.g. Amharic text). */
export function smsSegments(text: string): { encoding: 'GSM-7' | 'UCS-2'; units: number; segments: number } {
  let gsm = true;
  let units = 0;
  for (const ch of text) {
    if (GSM7_BASIC.includes(ch)) units += 1;
    else if (GSM7_EXT.includes(ch)) units += 2;
    else {
      gsm = false;
      break;
    }
  }
  if (gsm) {
    return { encoding: 'GSM-7', units, segments: units <= 160 ? 1 : Math.ceil(units / 153) };
  }
  const ucsUnits = [...text].reduce((n, ch) => n + ((ch.codePointAt(0) ?? 0) > 0xffff ? 2 : 1), 0);
  return { encoding: 'UCS-2', units: ucsUnits, segments: ucsUnits <= 70 ? 1 : Math.ceil(ucsUnits / 67) };
}
