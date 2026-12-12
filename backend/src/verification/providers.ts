/**
 * Official receipt adapters for Ethiopian banks/wallets. Each adapter turns user input (reference,
 * receipt link, QR text, account suffix, phone) into OFFICIAL request plans — URLs are always rebuilt
 * from templates; a user-supplied URL is only mined for its token. Endpoint knowledge comes from the
 * public receipt pages (see docs/verification.md for sources & status). Hosts (origin) and TLS mode are
 * admin-overridable at runtime (SystemConfig.verification.providers[id]).
 */
import { amountOf, dateOf, DEFAULT_SYNONYMS, extractFields, FieldSynonyms, parsePdf, pick } from './extract.ts';
import { emptyReceipt, HttpResponse, ParsedDocument, ProviderInfo, ReceiptData, RequestPlan, VerifyInput } from './types.ts';

export interface Adapter {
  info: ProviderInfo;
  /** Hostnames whose links identify this provider. */
  hosts: string[];
  plan(input: VerifyInput): RequestPlan[] | { error: string };
  parse(doc: ParsedDocument, res: HttpResponse): Promise<ReceiptData> | ReceiptData;
}

const enc = encodeURIComponent;
const digits = (s?: string | null) => (s ?? '').replace(/\D/g, '');

/** Parse a user-supplied link safely; returns null when it is not a URL for one of `hosts`. */
export function linkFor(raw: string | null | undefined, hosts: string[]): URL | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim().replace(/^(?!https?:\/\/)/i, 'https://'));
    const host = u.hostname.toLowerCase();
    return hosts.some((h) => host === h || host.endsWith(`.${h}`)) ? u : null;
  } catch {
    return null;
  }
}

const withSyn = (o: Partial<FieldSynonyms>): FieldSynonyms => ({ ...DEFAULT_SYNONYMS, ...o });

// ---------------------------------------------------------------------------------------------
// CBE — legacy PDF (apps.cbe.com.et:100) + mobile-banking JSON API (mb.cbe.com.et)
// ---------------------------------------------------------------------------------------------
const CBE_MB_HEADERS = {
  accept: 'application/json, text/plain, */*',
  origin: 'https://mbreciept.cbe.com.et',
  referer: 'https://mbreciept.cbe.com.et/',
  'x-app-id': 'd1292e42-7400-49de-a2d3-9731caa4c819',
  'x-app-version': '0a01980b-9859-1369-8198-59f403820000',
};
const cbeLegacy = (id: string): RequestPlan => ({ url: `https://apps.cbe.com.et:100/?id=${enc(id)}`, tls: 'insecure', expect: 'pdf', headers: { accept: 'application/pdf' } });
const cbeMb = (token: string): RequestPlan => ({ url: `https://mb.cbe.com.et/api/v1/transactions/public/transaction-detail/${enc(token)}`, expect: 'json', headers: CBE_MB_HEADERS });

const cbe: Adapter = {
  info: { id: 'cbe', name: 'Commercial Bank of Ethiopia', type: 'bank', status: 'WORKING', requiresAccount: true, accountDigits: 8, inputHint: 'Receipt link from the SMS, or FT reference + last 8 digits of the account' },
  hosts: ['apps.cbe.com.et', 'mbreciept.cbe.com.et', 'mbreceipt.cbe.com.et'],
  plan(input) {
    const link = linkFor(input.receiptUrl ?? input.qrData, this.hosts);
    if (link) {
      const host = link.hostname.toLowerCase();
      if (host.startsWith('mbrec')) {
        const token = link.pathname.replace(/^\/+|\/+$/g, '');
        if (!/^[A-Za-z0-9-]{12,60}$/.test(token)) return { error: 'Unrecognized CBE receipt link' };
        return [cbeMb(token)];
      }
      const id = link.searchParams.get('id');
      if (id && /^FT[A-Z0-9]{10}\d{8}$/i.test(id)) return [cbeLegacy(id.toUpperCase()), cbeMb(`${id.slice(0, 12)}-${id.slice(12)}`)];
      const branch = /BranchReceipt\/(FT[A-Z0-9]{10})&(\d{8})/i.exec(decodeURIComponent(link.pathname + link.search));
      if (branch) return [{ ...cbeLegacy(''), url: `https://apps.cbe.com.et:100/BranchReceipt/${branch[1].toUpperCase()}&${branch[2]}` }];
      return { error: 'Unrecognized CBE receipt link' };
    }
    const ref = (input.reference ?? '').trim();
    if (/^FT[A-Z0-9]{10}$/i.test(ref)) {
      const suffix = digits(input.accountSuffix).slice(-8);
      if (suffix.length !== 8) return { error: 'CBE needs the last 8 digits of the account (set it on the shop account)' };
      return [cbeLegacy(`${ref.toUpperCase()}${suffix}`), cbeMb(`${ref.toUpperCase()}-${suffix}`)];
    }
    if (/^FT[A-Z0-9]{10}\d{8}$/i.test(ref)) return [cbeLegacy(ref.toUpperCase()), cbeMb(`${ref.slice(0, 12)}-${ref.slice(12)}`)];
    if (/^(?:v2-)?[A-Za-z0-9]{15,40}$/.test(ref)) return [cbeMb(ref)];
    return { error: 'Provide the CBE receipt link or FT reference' };
  },
  parse(doc) {
    if (doc.json && typeof doc.json === 'object' && !Array.isArray(doc.json) && !(doc.json as { cells?: unknown }).cells) {
      const j = ((doc.json as { data?: unknown }).data ?? doc.json) as Record<string, unknown>;
      const r = emptyReceipt();
      const s = (k: string) => (j[k] === undefined || j[k] === null ? null : String(j[k]));
      r.payerName = s('debitAccountHolder');
      r.payerAccount = s('debitAccountNo');
      r.receiverName = s('creditAccountHolder');
      r.receiverAccount = s('creditAccountNo');
      r.amount = amountOf(s('creditAmount') ?? s('amountCredited') ?? s('debitAmount') ?? s('amountDebited'));
      const dt = Array.isArray(j.dateTimes) ? String(j.dateTimes[0] ?? '') : s('processingDate');
      r.date = dateOf(dt);
      r.reference = s('id') ?? s('creditTheirRef') ?? s('debitTheirRef');
      r.reason = Array.isArray(j.paymentDetails) ? String(j.paymentDetails[0] ?? '') || null : null;
      r.status = s('status') ?? 'COMPLETED';
      return r;
    }
    const t = doc.text;
    const g = (re: RegExp) => re.exec(t)?.[1]?.trim() ?? null;
    const accounts = [...t.matchAll(/Account\s*:?\s*([A-Z0-9]?\*{2,}\d{4})/g)].map((m) => m[1]);
    const r = emptyReceipt();
    r.payerName = g(/Payer\s*:?\s*(.*?)\s+Account/);
    r.receiverName = g(/Receiver\s*:?\s*(.*?)\s+Account/);
    r.payerAccount = accounts[0] ?? null;
    r.receiverAccount = accounts[1] ?? null;
    r.reason = g(/Reason\s*\/\s*Type of service\s*:?\s*(.*?)\s+Transferred Amount/);
    r.amount = amountOf(g(/Transferred Amount\s*:?\s*([\d,]+\.\d{2})/));
    r.reference = g(/Reference No\.?\s*\(VAT Invoice No\)\s*:?\s*([A-Z0-9]+)/);
    r.date = dateOf(g(/Payment Date & Time\s*:?\s*([\d/,: ]+[APM]{2})/), false);
    if (!r.amount) return extractFields(doc);
    r.status = 'COMPLETED';
    return r;
  },
};

// ---------------------------------------------------------------------------------------------
// telebirr — HTML receipt (geo-restricted to Ethiopian IPs: fine from a local server)
// ---------------------------------------------------------------------------------------------
const telebirr: Adapter = {
  info: { id: 'telebirr', name: 'telebirr', type: 'wallet', status: 'GEO_RESTRICTED', requiresAccount: false, inputHint: '10-character transaction number (e.g. DAV4D0PVWS) or receipt link' },
  hosts: ['transactioninfo.ethiotelecom.et'],
  plan(input) {
    const link = linkFor(input.receiptUrl ?? input.qrData, this.hosts);
    const ref = link ? /\/receipt\/([A-Za-z0-9]{8,14})/.exec(link.pathname)?.[1] : (input.reference ?? '').trim();
    if (!ref || !/^[A-Za-z0-9]{8,14}$/.test(ref)) return { error: 'Provide the telebirr transaction number' };
    return [{ url: `https://transactioninfo.ethiotelecom.et/receipt/${enc(ref.toUpperCase())}`, tls: 'insecure', expect: 'html' }];
  },
  parse(doc) {
    return parseTelebirrCells(((doc.json as { cells?: string[] } | null)?.cells ?? []).map((c) => c.trim()), doc);
  },
};

/**
 * telebirr receipt cells are bilingual labels ("የከፋይ ስም/Payer Name") each followed by its value cell.
 * A label must be the WHOLE cell (Amharic part, "/", English part): a value never matches a label, so a
 * missing value reads as null instead of the next label. Exported for tests.
 */
export function parseTelebirrCells(cells: string[], doc: ParsedDocument): ReceiptData {
  const isLabel = (c: string, en: RegExp) => c.length <= 90 && new RegExp(`(?:^|/)\\s*${en.source}\\s*$`, 'i').test(c);
  const anyLabel = (c: string) => /\/\s*[A-Za-z][A-Za-z .'()]{2,60}$/.test(c) && c.length <= 90;
  const after = (en: RegExp) => {
    const i = cells.findIndex((c) => isLabel(c, en));
    if (i < 0) return null;
    const v = cells[i + 1] ?? '';
    return v && !anyLabel(v) ? v : null;
  };
  const r = emptyReceipt();
  r.payerName = after(/Payer Name/);
  r.payerAccount = after(/Payer telebirr no\.?/);
  r.receiverName = after(/Credited Party name/);
  r.receiverAccount = after(/Credited party account no/) ?? after(/Bank account number/);
  r.status = after(/transaction status/);
  r.reason = after(/Payment Reason/);
  const airtimeFor = after(/Airtime purchased for/);
  if (airtimeFor) r.reason = [r.reason, `airtime for ${airtimeFor}`].filter(Boolean).join(' · ');
  // Invoice table: three header cells, then the values in the same order.
  const h = cells.findIndex((c) => isLabel(c, /Invoice No\.?/));
  if (h >= 0 && isLabel(cells[h + 1] ?? '', /Payment date/) && isLabel(cells[h + 2] ?? '', /Settled Amount/)) {
    r.reference = cells[h + 3] || null;
    r.date = dateOf(cells[h + 4] ?? null);
    r.amount = amountOf(cells[h + 5] ?? null);
  }
  if (!r.amount) {
    const f = extractFields(doc, withSyn({ amount: ['settled amount', 'total paid amount'] }));
    return { ...f, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)) } as ReceiptData;
  }
  return r;
}

// ---------------------------------------------------------------------------------------------
// Bank of Abyssinia — JSON slip API (id = FT reference (12) + last 5 account digits)
// ---------------------------------------------------------------------------------------------
const boa: Adapter = {
  info: { id: 'boa', name: 'Bank of Abyssinia', type: 'bank', status: 'WORKING', requiresAccount: true, accountDigits: 5, inputHint: 'Slip link from the SMS, or FT reference + last 5 account digits' },
  hosts: ['cs.bankofabyssinia.com'],
  plan(input) {
    const link = linkFor(input.receiptUrl ?? input.qrData, this.hosts);
    let id = link?.searchParams.get('trx') ?? null;
    if (!id) {
      const ref = (input.reference ?? '').trim().toUpperCase();
      if (/^FT[A-Z0-9]{10}\d{5}$/.test(ref)) id = ref;
      else if (/^FT[A-Z0-9]{10}$/.test(ref)) {
        const s = digits(input.accountSuffix).slice(-5);
        if (s.length !== 5) return { error: 'BoA needs the last 5 digits of the account' };
        id = `${ref}${s}`;
      }
    }
    if (!id || !/^[A-Z0-9]{12,20}$/i.test(id)) return { error: 'Provide the BoA slip link or FT reference' };
    return [{ url: `https://cs.bankofabyssinia.com/api/onlineSlip/getDetails/?id=${enc(id)}`, expect: 'json', headers: { accept: 'application/json' } }];
  },
  parse(doc) {
    const body = (doc.json as { body?: Array<Record<string, unknown>> } | null)?.body?.[0];
    if (!body) return extractFields(doc);
    const s = (...keys: string[]) => {
      for (const k of keys) if (body[k] !== undefined && body[k] !== null && String(body[k]).trim()) return String(body[k]).trim();
      return null;
    };
    const r = emptyReceipt();
    r.payerName = s("Payer's Name", 'Source Account Name');
    r.payerAccount = s("Payer's Account", 'Source Account');
    r.receiverName = s("Receiver's Name", 'Beneficiary Name');
    r.receiverAccount = s("Receiver's Account", 'Beneficiary Account');
    r.amount = amountOf(s('Transferred Amount', 'Transferred amount', 'Total Amount including VAT'));
    r.date = dateOf(s('Transaction Date'));
    r.reference = s('Transaction Reference', 'Payment Reference');
    r.reason = s('Narrative');
    r.status = 'COMPLETED';
    return r;
  },
};

// ---------------------------------------------------------------------------------------------
// Dashen — PDF receipt by FT reference
// ---------------------------------------------------------------------------------------------
const dashen: Adapter = {
  info: { id: 'dashen', name: 'Dashen Bank', type: 'bank', status: 'WORKING', requiresAccount: false, inputHint: '16-character transaction reference (e.g. 387WDTS252240001) or receipt link' },
  hosts: ['receipts.dashenbanksc.com', 'receipt.dashensuperapp.com', 'dashensuperapp.com'],
  plan(input) {
    const link = linkFor(input.receiptUrl ?? input.qrData, this.hosts);
    let ref = link ? /\/receipt\/([A-Za-z0-9]+)/.exec(link.pathname)?.[1] : (input.reference ?? '').trim();
    if (ref?.startsWith('superappreceipt_')) ref = undefined;
    if (!ref || !/^[A-Z0-9]{14,20}$/i.test(ref)) return { error: 'Provide the Dashen transaction reference' };
    ref = ref.toUpperCase();
    return [
      { url: `https://receipts.dashenbanksc.com/receipt/${enc(ref)}`, tls: 'insecure', expect: 'pdf' },
      { url: `https://receipt.dashensuperapp.com/receipt/${enc(ref)}`, tls: 'insecure', expect: 'pdf' },
    ];
  },
  parse: (doc) =>
    extractFields(
      doc,
      withSyn({
        amount: ['transaction amount', 'amount'],
        payerName: ['sender name'],
        payerAccount: ['sender account number', 'sender account'],
        receiverName: ['receiver name'],
        receiverAccount: ['receiver account', 'phone no'],
        reference: ['transaction reference', 'transfer reference'],
        date: ['transaction date'],
      }),
    ),
};

// ---------------------------------------------------------------------------------------------
// Awash — HTML share link (the token from the SMS link is required)
// ---------------------------------------------------------------------------------------------
const awash: Adapter = {
  info: { id: 'awash', name: 'Awash Bank', type: 'bank', status: 'WORKING', requiresAccount: false, inputHint: 'Full receipt link from the Awash SMS' },
  hosts: ['awashpay.awashbank.com'],
  plan(input) {
    const link = linkFor(input.receiptUrl ?? input.qrData, this.hosts);
    const token = link ? /^\/-([A-Za-z0-9]{6,14}-[A-Za-z0-9]{4,8})$/.exec(link.pathname)?.[1] : /^-?([A-Za-z0-9]{6,14}-[A-Za-z0-9]{4,8})$/.exec((input.reference ?? '').trim())?.[1];
    if (!token) return { error: 'Awash needs the full receipt link from the SMS' };
    return [{ url: `https://awashpay.awashbank.com:8225/-${token}`, tls: 'insecure', expect: 'html' }];
  },
  parse: (doc) =>
    extractFields(doc, withSyn({ amount: ['amount'], receiverName: ['receiver name', 'beneficiary name'], reference: ['transaction id', 'reference'], date: ['transaction date'] })),
};

// ---------------------------------------------------------------------------------------------
// Zemen — PDF share link: token = payer account last 8 + reference
// ---------------------------------------------------------------------------------------------
const zemen: Adapter = {
  info: { id: 'zemen', name: 'Zemen Bank', type: 'bank', status: 'BETA', requiresAccount: true, accountDigits: 8, inputHint: 'Receipt link from the SMS, or reference + last 8 digits of the payer account' },
  hosts: ['share.zemenbank.com'],
  plan(input) {
    const link = linkFor(input.receiptUrl ?? input.qrData, this.hosts);
    if (link) {
      const m = /^\/(ft|rt)\/([A-Za-z0-9]{16,40})\/pdf$/.exec(link.pathname);
      if (!m) return { error: 'Unrecognized Zemen receipt link' };
      return [{ url: `https://share.zemenbank.com/${m[1]}/${m[2]}/pdf`, expect: 'pdf' }];
    }
    const ref = (input.reference ?? '').trim().toUpperCase();
    const s = digits(input.accountSuffix).slice(-8);
    if (!/^[A-Z0-9]{12,20}$/.test(ref) || s.length !== 8) return { error: 'Zemen needs the receipt link, or reference + last 8 payer account digits' };
    return [{ url: `https://share.zemenbank.com/ft/${s}${ref}/pdf`, expect: 'pdf' }];
  },
  parse: (doc) =>
    extractFields(
      doc,
      withSyn({ amount: ['settled amount', 'transferred amount', 'amount', 'total amount paid'], receiverName: ['recipient name'], receiverAccount: ['recipient account no'], reference: ['reference no'], date: ['date'] }),
    ),
};

// ---------------------------------------------------------------------------------------------
// CBE Birr — PDF by TID + payer phone
// ---------------------------------------------------------------------------------------------
const cbebirr: Adapter = {
  info: { id: 'cbebirr', name: 'CBE Birr', type: 'wallet', status: 'BETA', requiresAccount: false, requiresPhone: true, inputHint: 'Transaction ID (10-11 chars) + CBE Birr phone number' },
  hosts: ['cbepay1.cbe.com.et'],
  plan(input) {
    const link = linkFor(input.receiptUrl ?? input.qrData, this.hosts);
    const tid = (link?.searchParams.get('TID') ?? input.reference ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{8,12}$/.test(tid)) return { error: 'Provide the CBE Birr transaction ID' };
    // The receipt is keyed by TID + a wallet phone. Which party's phone depends on the transfer type (a
    // transfer from a CBE bank account has no payer wallet), so every known candidate is tried in order.
    const phones = [link?.searchParams.get('PH'), input.phoneNumber, ...(input.phoneCandidates ?? [])]
      .map((p) => digits(p))
      .filter((p) => p.length >= 9 && /^(?:251|0)?[79]\d{8}$/.test(p))
      .map((p) => p.slice(-9));
    const unique = [...new Set(phones)].slice(0, 4);
    if (!unique.length) return { error: 'CBE Birr needs the phone number of the CBE Birr account' };
    return unique.flatMap((local9) =>
      [`251${local9}`, `0${local9}`].map((p) => ({ url: `https://cbepay1.cbe.com.et/aureceipt?TID=${enc(tid)}&PH=${p}`, tls: 'insecure' as const, expect: 'pdf' as const })),
    );
  },
  parse(doc) {
    const r = extractFields(doc, withSyn({ amount: ['paid amount', 'amount'] }));
    const row = /([A-Z0-9]{10})(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})([\d.]+)/.exec(doc.text);
    if (row) {
      r.reference ??= row[1];
      r.date ??= dateOf(row[2]);
      r.amount ??= amountOf(row[3]);
    }
    r.status ??= /Transaction Status\s+([A-Za-z]+)/.exec(doc.text)?.[1] ?? null;
    return r;
  },
};

// ---------------------------------------------------------------------------------------------
// M-Pesa Ethiopia — JSON envelope with base64 PDF (geo-restricted)
// ---------------------------------------------------------------------------------------------
const mpesa: Adapter = {
  info: { id: 'mpesa', name: 'M-Pesa Ethiopia', type: 'wallet', status: 'GEO_RESTRICTED', requiresAccount: false, inputHint: '10-character transaction number (e.g. UE20VG1GS8)' },
  hosts: ['m-pesabusiness.safaricom.et'],
  plan(input) {
    const ref = (input.reference ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(ref)) return { error: 'Provide the 10-character M-Pesa transaction number' };
    return [{ url: `https://m-pesabusiness.safaricom.et/api/receipt/getReceipt?trxNo=${enc(ref)}`, expect: 'json', tls: 'insecure', headers: { referer: 'https://m-pesabusiness.safaricom.et/', accept: 'application/json' } }];
  },
  async parse(doc) {
    const b64 = (doc.json as { base64Data?: string } | null)?.base64Data;
    if (!b64) return emptyReceipt();
    const pdf = await parsePdf(Buffer.from(b64, 'base64'));
    const t = pdf.text;
    const r = extractFields(pdf, withSyn({ amount: ['total'], payerName: ['payer name'], receiverName: ['receiver name'], reference: ['transaction id', 'receipt no'] }));
    r.amount ??= amountOf(/TOTAL\s*([\d,]+\.\d{2})/.exec(t)?.[1] ?? null);
    r.reference ??= /TRANSACTION ID\s*([A-Z0-9]+)/.exec(t)?.[1] ?? null;
    r.date ??= dateOf(/(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/.exec(t)?.[1] ?? null);
    return r;
  },
};

// ---------------------------------------------------------------------------------------------
// Beta adapters (public receipt hosts known, formats less verified) — generic label extraction
// ---------------------------------------------------------------------------------------------
function simple(
  id: string,
  name: string,
  hosts: string[],
  build: (input: VerifyInput, link: URL | null) => string | null,
  hint: string,
  opts: { tls?: 'strict' | 'insecure'; type?: ProviderInfo['type']; dayFirst?: boolean } = {},
): Adapter {
  return {
    info: { id, name, type: opts.type ?? 'bank', status: 'BETA', requiresAccount: false, inputHint: hint },
    hosts,
    plan(input) {
      const link = linkFor(input.receiptUrl ?? input.qrData, hosts);
      const url = build(input, link);
      return url ? [{ url, tls: opts.tls, expect: 'auto' }] : { error: hint };
    },
    parse: (doc) => extractFields(doc, DEFAULT_SYNONYMS, opts.dayFirst ?? true),
  };
}

const tok = (s: string | null | undefined, re: RegExp) => {
  const v = (s ?? '').trim();
  return re.test(v) ? v : null;
};

const siinqee = simple('siinqee', 'Siinqee Bank', ['receipts.siinqeebank.com'], (i, l) => {
  const ref = l ? /\/generate\/([A-Za-z0-9]{10,24})/.exec(l.pathname)?.[1] : tok(i.reference, /^[A-Za-z0-9]{10,24}$/);
  return ref ? `https://receipts.siinqeebank.com:871/generate/${enc(ref)}` : null;
}, '16-character reference (case-sensitive) or receipt link', { tls: 'insecure' });

const abay = simple('abay', 'Abay Bank', ['abaymobile.com.et'], (i, l) => {
  const code = l ? /\/info\/([A-Za-z0-9]{12,40})/.exec(l.pathname)?.[1] : tok(i.reference, /^[A-Za-z0-9]{12,40}$/);
  return code ? `https://abaymobile.com.et/info/${enc(code)}` : null;
}, 'Receipt link or code from the Abay SMS');

const amhara = simple('amhara', 'Amhara Bank', ['transaction.amharabank.com.et'], (i, l) => {
  const ref = l ? (l.searchParams.get('trx') ?? l.pathname.replace(/\//g, '')) : i.reference;
  const v = tok(ref, /^FT[A-Za-z0-9]{10}$/i);
  return v ? `https://transaction.amharabank.com.et/${enc(v.toUpperCase())}` : null;
}, '12-character FT reference');

const wegagen = simple('wegagen', 'Wegagen Bank', ['transinfo.wegagenbanksc.com.et', 'wegagenbanksc.com.et'], (i, l) => {
  const id = l ? (l.searchParams.get('id') ?? /\/txn\/([A-Za-z0-9]+)/.exec(l.pathname)?.[1] ?? null) : tok(i.reference, /^[A-Za-z0-9]{20,30}$/);
  return id ? `https://transinfo.wegagenbanksc.com.et:8011/sms_wega/txn/${enc(id)}` : null;
}, '24-character share id from the Wegagen SMS link', { tls: 'insecure' });

const bunna = simple('bunna', 'Bunna Bank', ['online.bunnabanksc.com'], (i, l) => {
  const t = l ? (/receipt-v2\/([A-Za-z0-9+/=_-]{20,80})/.exec(l.hash + l.pathname)?.[1] ?? null) : tok(i.reference, /^[A-Za-z0-9+/=_-]{20,80}$/);
  return t ? `https://online.bunnabanksc.com/st_backend/api/v1/advice?data=${enc(t)}` : null;
}, 'Receipt link from the Bunna SMS/QR');

const hijra = simple('hijra', 'Hijra Bank', ['receipt.hijradigital.com'], (i, l) => {
  const r = l ? l.searchParams.get('refNo') : tok(i.reference, /^\d{4,12}$/);
  return r ? `https://receipt.hijradigital.com/pdf?refNo=${enc(r)}` : null;
}, 'Numeric reference from the Hijra QR');

const rammis = simple('rammis', 'Rammis Bank', ['invoice.rammisbank.et'], (i, l) => {
  const r = l ? l.searchParams.get('refNo') : tok(i.reference, /^\d{4,12}$/);
  return r ? `https://invoice.rammisbank.et/pdf?refNo=${enc(r)}` : null;
}, 'Numeric reference from the Rammis QR');

const ebirr = simple('ebirr', 'eBirr (Coopay / Nib / Wegagen / Ahadu / Kaafi)', ['receipt.ebirr.com'], (_i, l) => {
  const m = l ? /^\/(nib|wegagen|ahadu|kaafimf|coopay|siinqee)\/([A-Za-z0-9_-]{10,60})$/.exec(l.pathname) : null;
  return m ? `https://receipt.ebirr.com/${m[1]}/${m[2]}` : null;
}, 'Full receipt.ebirr.com link from the SMS', { type: 'wallet' });

export const ADAPTERS: Adapter[] = [cbe, telebirr, boa, dashen, awash, zemen, cbebirr, mpesa, siinqee, abay, amhara, wegagen, bunna, hijra, rammis, ebirr];
export const ADAPTER_BY_ID = new Map(ADAPTERS.map((a) => [a.info.id, a]));

/** Identify the provider of a receipt link / QR payload by hostname. */
export function detectProvider(input: VerifyInput): Adapter | null {
  const raw = input.receiptUrl ?? input.qrData;
  if (!raw) return null;
  return ADAPTERS.find((a) => linkFor(raw, a.hosts) !== null) ?? null;
}

export { pick };
