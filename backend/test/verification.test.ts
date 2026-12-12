import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isAllowedEndpoint } from '../src/delivery/push.service.ts';
import { allOk, runChecks } from '../src/verification/checks.ts';
import { amountOf, dateOf, extractFields, last4, parseHtml } from '../src/verification/extract.ts';
import { ADAPTER_BY_ID, detectProvider, linkFor, parseTelebirrCells } from '../src/verification/providers.ts';
import { emptyReceipt, type RequestPlan } from '../src/verification/types.ts';
import { applyOverride, localMobile, maskAccount, saneReceiptDate } from '../src/verification/verification.service.ts';

const plans = (id: string, input: Parameters<NonNullable<ReturnType<typeof ADAPTER_BY_ID.get>>['plan']>[0]) => {
  const r = ADAPTER_BY_ID.get(id)!.plan(input);
  if ('error' in r) throw new Error(r.error);
  return r.map((p) => p.url);
};

describe('provider detection and request plans', () => {
  it('detects providers from official receipt links only', () => {
    expect(detectProvider({ receiptUrl: 'https://apps.cbe.com.et:100/?id=FT24345ABCDE12345678' })?.info.id).toBe('cbe');
    expect(detectProvider({ receiptUrl: 'https://transactioninfo.ethiotelecom.et/receipt/DAV4D0PVWS' })?.info.id).toBe('telebirr');
    expect(detectProvider({ receiptUrl: 'https://evil.example/receipt/DAV4D0PVWS' })).toBeNull();
    expect(detectProvider({ receiptUrl: 'https://transactioninfo.ethiotelecom.et.evil.example/receipt/X' })).toBeNull();
  });

  it('linkFor rejects look-alike hosts', () => {
    expect(linkFor('https://cs.bankofabyssinia.com/slip/?trx=FT1', ['cs.bankofabyssinia.com'])).not.toBeNull();
    expect(linkFor('https://cs.bankofabyssinia.com@evil.example/', ['cs.bankofabyssinia.com'])).toBeNull();
    expect(linkFor('not a url', ['cs.bankofabyssinia.com'])).toBeNull();
  });

  it('CBE: link or FT + last 8 digits → official URLs (never the user URL)', () => {
    const fromLink = plans('cbe', { receiptUrl: 'https://apps.cbe.com.et:100/?id=FT24345ABCDE12345678&x=https://evil' });
    expect(fromLink[0]).toBe('https://apps.cbe.com.et:100/?id=FT24345ABCDE12345678');
    expect(fromLink).toContain('https://mb.cbe.com.et/api/v1/transactions/public/transaction-detail/FT24345ABCDE-12345678');
    expect(plans('cbe', { reference: 'ft24345abcde', accountSuffix: '1000*****12345678' })[0]).toBe('https://apps.cbe.com.et:100/?id=FT24345ABCDE12345678');
    expect(ADAPTER_BY_ID.get('cbe')!.plan({ reference: 'FT24345ABCDE', accountSuffix: '5678' })).toHaveProperty('error');
  });

  it('telebirr, BoA, Dashen', () => {
    expect(plans('telebirr', { reference: 'dav4d0pvws' })).toEqual(['https://transactioninfo.ethiotelecom.et/receipt/DAV4D0PVWS']);
    expect(plans('boa', { reference: 'FT24345ABCDE', accountSuffix: '12345' })).toEqual([
      'https://cs.bankofabyssinia.com/api/onlineSlip/getDetails/?id=FT24345ABCDE12345',
    ]);
    expect(plans('dashen', { reference: '387WDTS252240001' })).toHaveLength(2);
    expect(ADAPTER_BY_ID.get('telebirr')!.plan({ reference: '../../etc' })).toHaveProperty('error');
  });

  it('admin origin override keeps path and query', () => {
    const p: RequestPlan = { url: 'https://receipts.dashenbanksc.com/receipt/ABC?x=1', expect: 'pdf', tls: 'strict' };
    expect(applyOverride(p, { origin: 'https://new-host.dashenbanksc.com:8443', tls: 'insecure' })).toMatchObject({
      url: 'https://new-host.dashenbanksc.com:8443/receipt/ABC?x=1',
      tls: 'insecure',
    });
    expect(applyOverride(p, undefined)).toBe(p);
  });
});

describe('receipt extraction', () => {
  it('amounts and EAT dates', () => {
    expect(amountOf('ETB 1,500.00')).toBe('1500.00');
    expect(amountOf('25,000 Birr')).toBe('25000.00');
    expect(dateOf('10/12/2026 10:15:00')?.toISOString()).toBe('2026-12-10T07:15:00.000Z');
    expect(dateOf('2026-12-10 10:15')?.toISOString()).toBe('2026-12-10T07:15:00.000Z');
    expect(dateOf('10-Dec-2026 01:15 PM')?.toISOString()).toBe('2026-12-10T10:15:00.000Z');
    expect(dateOf('2026-12-10T07:15:00Z')?.toISOString()).toBe('2026-12-10T07:15:00.000Z');
    expect(dateOf('garbage')).toBeNull();
  });

  it('label/value tables', () => {
    const doc = parseHtml(`<table>
      <tr><td>Payer Name</td><td>ABEBE KEBEDE</td></tr>
      <tr><td>Receiver Name</td><td>BOLE MINI MARKET</td></tr>
      <tr><td>Transferred Amount</td><td>1,500.00 ETB</td></tr>
      <tr><td>Transaction Date</td><td>10/12/2026 10:15:00</td></tr>
      <tr><td>Reference No</td><td>FT24345ABCDE</td></tr></table>`);
    const r = extractFields(doc);
    expect(r).toMatchObject({ payerName: 'ABEBE KEBEDE', receiverName: 'BOLE MINI MARKET', amount: '1500.00', reference: 'FT24345ABCDE' });
    expect(r.date?.toISOString()).toBe('2026-12-10T07:15:00.000Z');
  });

  it('masks accounts before storage', () => {
    expect(last4('1000****12345678')).toBe('5678');
    expect(maskAccount('1000123456789')).toBe('****6789');
    expect(maskAccount(null)).toBeNull();
  });
});

describe('fraud checks', () => {
  const receipt = { ...emptyReceipt(), amount: '1500.00', receiverAccount: '1****6171', status: 'Completed', date: new Date('2026-12-10T07:15:00Z') };

  it('all good', () => {
    const checks = runChecks(receipt, {
      expectedAmount: '1500.00',
      direction: 'CREDIT',
      shopAccountSuffixes: ['1000226171'],
      occurredAt: new Date('2026-12-10T07:16:00Z'),
      referenceUsedBy: null,
    });
    expect(checks.map((c) => c.name)).toEqual(['STATUS_COMPLETED', 'AMOUNT_MATCH', 'RECEIVER_ACCOUNT_MATCH', 'DATE_WINDOW', 'REFERENCE_UNUSED']);
    expect(allOk(checks)).toBe(true);
  });

  it('paid to someone else / wrong amount / reused receipt / old receipt', () => {
    const checks = runChecks(receipt, {
      expectedAmount: '15000.00',
      direction: 'CREDIT',
      shopAccountSuffixes: ['9999'],
      occurredAt: new Date('2026-12-14T07:15:00Z'),
      referenceUsedBy: 'already checked on 2026-12-09',
    });
    expect(checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(['AMOUNT_MATCH', 'RECEIVER_ACCOUNT_MATCH', 'DATE_WINDOW', 'REFERENCE_UNUSED']);
  });

  it('failed or reversed transfers never verify', () => {
    expect(allOk(runChecks({ ...receipt, status: 'Reversed' }, {}))).toBe(false);
    expect(allOk(runChecks({ ...receipt, status: 'Pending' }, {}))).toBe(false);
  });
});

describe('telebirr receipt (real layout, nested tables)', () => {
  // Redacted copy of a real receipt for an airtime purchase (names, numbers and reference replaced).
  const html = readFileSync(new URL('./fixtures/receipts/telebirr-airtime.html', import.meta.url), 'utf8');

  it('reads values, never labels, from the bilingual cells', async () => {
    const doc = parseHtml(html);
    const r = await ADAPTER_BY_ID.get('telebirr')!.parse(doc, { status: 200, contentType: 'text/html', body: Buffer.from(html), url: '' });
    expect(r).toMatchObject({
      payerName: 'ABEBE KEBEDE TESTER',
      payerAccount: '2519****0000',
      receiverName: 'Ethio telecom',
      receiverAccount: '111222',
      status: 'Completed',
      reference: 'DLC4TEST01',
      amount: '1.00',
    });
    expect(r.reason).toContain('airtime for 911000000');
    expect(r.date?.toISOString()).toBe('2026-12-12T20:53:46.000Z'); // 23:53:46 EAT, not the 2003 VAT date
  });

  it('an airtime purchase (money out) verifies against its SMS', async () => {
    const doc = parseHtml(html);
    const r = await ADAPTER_BY_ID.get('telebirr')!.parse(doc, { status: 200, contentType: 'text/html', body: Buffer.from(html), url: '' });
    const checks = runChecks(r, {
      expectedAmount: '1.00',
      direction: 'DEBIT',
      shopAccountSuffixes: ['0911000000'],
      occurredAt: new Date('2026-12-12T20:53:50Z'),
      referenceUsedBy: null,
    });
    expect(checks.map((c) => c.name)).toEqual(['STATUS_COMPLETED', 'AMOUNT_MATCH', 'DATE_WINDOW', 'REFERENCE_UNUSED']);
    expect(allOk(checks)).toBe(true);
  });

  it('a missing value reads as null, not as the next label', () => {
    const r = parseTelebirrCells(['የከፋይ ስም/Payer Name', 'የከፋይ ቴሌብር ቁ./Payer telebirr no.', '2519****0000'], parseHtml('<p></p>'));
    expect(r.payerName).toBeNull();
    expect(r.payerAccount).toBe('2519****0000');
  });

  it('issuer registration details never fill transaction fields', () => {
    const doc = parseHtml('<table><tr><td>VAT Reg. Date</td><td>01/01/2003</td></tr><tr><td>Payment date</td><td>12-12-2026 23:53:46</td></tr></table>');
    expect(extractFields(doc).date?.toISOString()).toBe('2026-12-12T20:53:46.000Z');
    expect(saneReceiptDate(new Date('2003-01-01T00:00:00Z'))).toBeNull();
    expect(saneReceiptDate(new Date(Date.now() + 10 * 86_400_000))).toBeNull();
    expect(saneReceiptDate(new Date('2026-12-12T20:53:46Z'))?.toISOString()).toBe('2026-12-12T20:53:46.000Z');
  });
});

describe('CBE Birr receipts are keyed by a wallet phone', () => {
  it('tries the link phone, then every candidate, in both prefixes', () => {
    expect(plans('cbebirr', { reference: 'cfc5k4pnef', phoneNumber: '+251911000001', phoneCandidates: ['0911000001', '0922000002', '2519****1234'] })).toEqual([
      'https://cbepay1.cbe.com.et/aureceipt?TID=CFC5K4PNEF&PH=251911000001',
      'https://cbepay1.cbe.com.et/aureceipt?TID=CFC5K4PNEF&PH=0911000001',
      'https://cbepay1.cbe.com.et/aureceipt?TID=CFC5K4PNEF&PH=251922000002',
      'https://cbepay1.cbe.com.et/aureceipt?TID=CFC5K4PNEF&PH=0922000002',
    ]);
    expect(plans('cbebirr', { receiptUrl: 'https://cbepay1.cbe.com.et/aureceipt?TID=CFC5K4PNEF&PH=251933000003' })[0]).toBe(
      'https://cbepay1.cbe.com.et/aureceipt?TID=CFC5K4PNEF&PH=251933000003',
    );
    expect(ADAPTER_BY_ID.get('cbebirr')!.plan({ reference: 'CFC5K4PNEF', phoneCandidates: ['1000123456789'] })).toHaveProperty('error');
  });

  it('normalizes Ethiopian mobile numbers', () => {
    expect(localMobile('+251 911-000-001')).toBe('911000001');
    expect(localMobile('0711000001')).toBe('711000001');
    expect(localMobile('2519****1234')).toBeNull();
    expect(localMobile('1000123456789')).toBeNull();
  });
});

describe('status wording', () => {
  const base = { ...emptyReceipt(), amount: '10.00' };
  it('unknown status text is not evidence either way', () => {
    expect(runChecks({ ...base, status: 'የከፋይ ስም/Payer Name' }, {}).map((c) => c.name)).not.toContain('STATUS_COMPLETED');
    expect(allOk(runChecks({ ...base, status: 'Completed' }, {}))).toBe(true);
    expect(allOk(runChecks({ ...base, status: 'Declined' }, {}))).toBe(false);
  });
  it('money out is never checked against the shop receiving account', () => {
    const r = { ...base, receiverAccount: '****9999' };
    expect(runChecks(r, { direction: 'DEBIT', shopAccountSuffixes: ['1111'] }).map((c) => c.name)).not.toContain('RECEIVER_ACCOUNT_MATCH');
    expect(runChecks(r, { direction: 'CREDIT', shopAccountSuffixes: ['1111'] }).map((c) => c.name)).toContain('RECEIVER_ACCOUNT_MATCH');
  });
});

describe('UnifiedPush endpoint allowlist (SSRF)', () => {
  const allow = ['ntfy.sh'];
  it.each([
    ['https://ntfy.sh/upAbc', true],
    ['https://push.ntfy.sh/upAbc', true],
    ['http://ntfy.sh/upAbc', false],
    ['https://127.0.0.1/up', false],
    ['https://[::1]/up', false],
    ['https://localhost/up', false],
    ['https://ntfy.sh.evil.example/up', false],
    ['https://evil.example/up', false],
  ])('%s → %s', (url, ok) => expect(isAllowedEndpoint(url, allow)).toBe(ok));
});
