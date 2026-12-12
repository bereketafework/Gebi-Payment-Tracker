/**
 * Turns an official receipt (HTML / PDF / JSON) into label→value pairs and normalized fields.
 * Label synonyms come from the public receipt formats of each bank (see docs/verification.md).
 */
import * as cheerio from 'cheerio';
import { normalizeMoney } from '../common/money.ts';
import { emptyReceipt, HttpResponse, ParsedDocument, ReceiptData } from './types.ts';

export const normLabel = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

export async function parseDocument(res: HttpResponse): Promise<ParsedDocument> {
  const ct = res.contentType.toLowerCase();
  const head = res.body.subarray(0, 5).toString('latin1');
  if (head === '%PDF-' || ct.includes('pdf')) return parsePdf(res.body);
  const text = res.body.toString('utf8');
  if (ct.includes('json') || /^\s*[[{]/.test(text)) {
    try {
      return parseJson(JSON.parse(text));
    } catch {
      /* fall through to HTML */
    }
  }
  return parseHtml(text);
}

export function parseHtml(html: string): ParsedDocument {
  const $ = cheerio.load(html);
  $('script,style,noscript').remove();
  const pairs: Array<[string, string]> = [];
  // Only innermost rows/cells: receipts nest tables, and an outer cell's text holds every label and value
  // of its inner table (telebirr), which would otherwise match first and yield a label as the value.
  $('tr').each((_, tr) => {
    if ($(tr).find('table').length > 0) return;
    const cells = $(tr)
      .children('td,th')
      .map((__, c) => clean($(c).text()))
      .get()
      .filter((c) => c !== ':' && c !== '');
    if (cells.length >= 2) pairs.push([normLabel(cells[0]), cells[cells.length - 1]]);
  });
  $('dt').each((_, dt) => {
    const dd = $(dt).next('dd');
    if (dd.length) pairs.push([normLabel($(dt).text()), clean(dd.text())]);
  });
  // Two-span grid rows (CBE mbreciept v2): <div class="grid ..."><span>Label:</span><span>Value</span></div>
  $('div').each((_, div) => {
    const spans = $(div).children('span');
    if (spans.length === 2) pairs.push([normLabel($(spans[0]).text()), clean($(spans[1]).text())]);
  });
  const text = clean($('body').text() || $.root().text());
  for (const m of text.matchAll(/([A-Za-z][A-Za-z /&().'-]{2,40}):\s*([^:]{1,80}?)(?=\s+[A-Z][A-Za-z /&().'-]{2,40}:|$)/g)) {
    pairs.push([normLabel(m[1]), clean(m[2])]);
  }
  // Telebirr-style header row followed by a value row (innermost cells only, in document order).
  const cells = $('td')
    .filter((_, c) => $(c).find('td').length === 0)
    .map((_, c) => clean($(c).text()))
    .get();
  return { pairs, text, json: { cells } };
}

export async function parsePdf(buf: Buffer): Promise<ParsedDocument> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  const flat = clean(Array.isArray(text) ? text.join(' ') : text);
  const pairs: Array<[string, string]> = [];
  for (const m of flat.matchAll(/([A-Za-z][A-Za-z /&().'-]{2,50}?)\s*:\s*(.{1,80}?)(?=\s+[A-Z][A-Za-z /&().'-]{2,50}?\s*:|$)/g)) {
    pairs.push([normLabel(m[1]), clean(m[2])]);
  }
  return { pairs, text: flat, json: null };
}

export function parseJson(json: unknown): ParsedDocument {
  const pairs: Array<[string, string]> = [];
  const walk = (v: unknown, key: string) => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, k);
    else pairs.push([normLabel(key.replace(/([a-z])([A-Z])/g, '$1 $2')), String(v)]);
  };
  walk(json, '');
  return { pairs, text: pairs.map(([k, v]) => `${k}: ${v}`).join(' '), json };
}

/**
 * Labels that never carry transaction fields: the issuer's own tax registration ("VAT Reg. Date
 * 01/01/2003" on every telebirr receipt) and amounts in words.
 */
export const NON_TRANSACTION_LABELS = ['word', 'vat reg', 'tin no', 'p o box'];

/** First pair whose normalized label contains one of the synonyms (in synonym priority order). */
export function pick(doc: ParsedDocument, synonyms: string[], exclude: string[] = NON_TRANSACTION_LABELS): string | null {
  for (const syn of synonyms.map(normLabel)) {
    for (const [label, value] of doc.pairs) {
      if (!value) continue;
      if (exclude.some((x) => label.includes(x))) continue;
      if (label === syn || label.includes(syn)) return value;
    }
  }
  return null;
}

export function amountOf(v: string | null): string | null {
  if (!v) return null;
  const m = /(\d[\d,]*(?:\.\d+)?)/.exec(v.replace(/ETB|Birr|Br\.?/gi, ' '));
  return m ? normalizeMoney(m[1]) : null;
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** Parses the date formats Ethiopian receipts use; naive times are interpreted as EAT (UTC+3). */
export function dateOf(v: string | null, dayFirst = true): Date | null {
  if (!v) return null;
  const s = v.trim();
  const eat = (y: number, mo: number, d: number, h = 0, mi = 0, se = 0) => {
    const t = Date.UTC(y, mo, d, h - 3, mi, se);
    return Number.isNaN(t) || mo < 0 || mo > 11 || d < 1 || d > 31 ? null : new Date(t);
  };
  const ampm = (h: number, ap?: string) => (ap ? (ap.toUpperCase() === 'PM' ? (h % 12) + 12 : h % 12) : h);
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.exec(s))) return new Date(s);
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s)))
    return eat(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  if ((m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4}),?\s*(?:(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?)?/i.exec(s))) {
    let y = +m[3];
    if (y < 100) y += 2000;
    const [d, mo] = dayFirst ? [+m[1], +m[2]] : [+m[2], +m[1]];
    return eat(y, mo - 1, d, ampm(+(m[4] ?? 0), m[7]), +(m[5] ?? 0), +(m[6] ?? 0));
  }
  if ((m = /^(\d{1,2})[- ]([A-Za-z]{3})[A-Za-z]*[- ,]+(\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?)?/i.exec(s)))
    return eat(+m[3], MONTHS[m[2].toLowerCase()] ?? -1, +m[1], ampm(+(m[4] ?? 0), m[7]), +(m[5] ?? 0), +(m[6] ?? 0));
  if ((m = /^([A-Za-z]{3})[A-Za-z]* (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?/i.exec(s)))
    return eat(+m[3], MONTHS[m[1].toLowerCase()] ?? -1, +m[2], ampm(+m[4], m[7]), +m[5], +(m[6] ?? 0));
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return eat(+m[1], +m[2] - 1, +m[3]);
  return null;
}

export interface FieldSynonyms {
  amount: string[];
  payerName: string[];
  payerAccount: string[];
  receiverName: string[];
  receiverAccount: string[];
  date: string[];
  reference: string[];
  reason: string[];
  status: string[];
}

export const DEFAULT_SYNONYMS: FieldSynonyms = {
  amount: ['transferred amount', 'settled amount', 'transaction amount', 'credit amount', 'amount credited', 'paid amount', 'amount'],
  payerName: ['payer name', 'payer s name', 'source account name', 'sender name', 'debit account holder', 'payer', 'የከፋይ ስም'],
  payerAccount: ['payer account', 'payer s account', 'source account', 'sender account', 'debit account no', 'payer telebirr no'],
  receiverName: ['receiver name', 'receiver s name', 'beneficiary name', 'credited party name', 'credit account holder', 'recipient name', 'receiver'],
  receiverAccount: ['receiver account', 'receiver s account', 'beneficiary account', 'credited party account no', 'credit account no', 'recipient account no', 'receiver number'],
  date: ['payment date time', 'payment date', 'transaction date', 'date times', 'processing date', 'date'],
  reference: ['reference no', 'transaction reference', 'invoice no', 'transaction id', 'receipt no', 'reference'],
  reason: ['reason type of service', 'payment reason', 'narrative', 'transaction description', 'remark', 'reason'],
  status: ['transaction status', 'status'],
};

export function extractFields(doc: ParsedDocument, syn: FieldSynonyms = DEFAULT_SYNONYMS, dayFirst = true): ReceiptData {
  const r = emptyReceipt();
  r.amount = amountOf(pick(doc, syn.amount));
  r.payerName = pick(doc, syn.payerName);
  r.payerAccount = pick(doc, syn.payerAccount);
  r.receiverName = pick(doc, syn.receiverName);
  r.receiverAccount = pick(doc, syn.receiverAccount);
  r.date = dateOf(pick(doc, syn.date), dayFirst);
  r.reference = pick(doc, syn.reference);
  r.reason = pick(doc, syn.reason);
  r.status = pick(doc, syn.status);
  return r;
}

/** True when the extraction found enough to call it a receipt (amount + at least one party). */
export const isMeaningful = (r: ReceiptData) => !!r.amount && !!(r.payerName || r.receiverName || r.reference);

export const last4 = (s: string | null | undefined) => (s ? (s.replace(/\D/g, '').slice(-4) || null) : null);
