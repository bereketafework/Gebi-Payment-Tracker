import { formatMoney } from '../common/money.ts';
import type { TransactionView } from '../transactions/transaction-view.ts';

/** FCM data payload (all values strings, ≤ 4 KB) — docs/api-contract.md §6. */
export function pushPayload(view: TransactionView, deliveryId: string, type = 'transaction.new'): Record<string, string> {
  const sign = view.direction === 'CREDIT' ? '+' : '-';
  const short = view.providerName.length > 18 ? view.provider.toUpperCase() : view.providerName;
  const bodyParts: string[] = [];
  if (view.counterparty) bodyParts.push(`${view.direction === 'CREDIT' ? 'From' : 'To'} ${view.counterparty}`);
  if (view.reference) bodyParts.push(`Ref ${view.reference}`);
  bodyParts.push(verificationLabel(view.verification.status, view.flags));
  return {
    type,
    deliveryId,
    transactionId: view.id,
    shopId: view.shopId,
    shopName: view.shopName.slice(0, 60),
    title: `${sign}${formatMoney(view.amount)} ${view.currency} · ${short}`.slice(0, 120),
    body: bodyParts.join(' · ').slice(0, 300),
    direction: view.direction,
    amount: view.amount,
    provider: view.provider,
    verification: view.verification.status,
    flags: view.flags.join(','),
    sentAt: new Date().toISOString(),
  };
}

export function verificationLabel(status: string, flags: string[]): string {
  if (flags.includes('SPOOF_SUSPECT')) return '⚠ Possible fake SMS';
  switch (status) {
    case 'VERIFIED':
      return 'Verified ✓';
    case 'PENDING':
      return 'Verifying…';
    case 'MISMATCH':
      return '⚠ Receipt mismatch';
    case 'NOT_FOUND':
      return '⚠ Not found at bank';
    default:
      return 'Not verified';
  }
}

export function emailContent(view: TransactionView, webUrl: string) {
  const sign = view.direction === 'CREDIT' ? '+' : '-';
  const subject = `Gebi ${view.shopName}: ${sign}${formatMoney(view.amount)} ${view.currency} ${view.providerName}`;
  const rows: Array<[string, string | null]> = [
    ['Shop', view.shopName],
    ['Bank / wallet', view.providerName],
    ['Direction', view.direction === 'CREDIT' ? 'Money in' : 'Money out'],
    ['Amount', `${formatMoney(view.amount)} ${view.currency}`],
    [view.direction === 'CREDIT' ? 'From' : 'To', view.counterparty],
    ['Reason', view.reason],
    ['Reference', view.reference],
    ['Balance', view.balance ? `${formatMoney(view.balance)} ${view.currency}` : null],
    ['Time', new Date(view.occurredAt).toLocaleString('en-GB', { timeZone: 'Africa/Addis_Ababa' })],
    ['Verification', verificationLabel(view.verification.status, view.flags)],
  ];
  const visible = rows.filter((r): r is [string, string] => !!r[1]);
  const text = `${visible.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nOpen Gebi: ${webUrl}`;
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  const html = `<!doctype html><html><body style="font-family:system-ui,Segoe UI,Arial,sans-serif;background:#f6f7f9;padding:24px">
<table style="max-width:480px;margin:auto;background:#fff;border-radius:12px;padding:20px;border:1px solid #e5e7eb">
<tr><td colspan="2" style="font-size:22px;font-weight:700;color:${view.direction === 'CREDIT' ? '#047857' : '#b91c1c'};padding-bottom:12px">${esc(`${sign}${formatMoney(view.amount)} ${view.currency}`)}</td></tr>
${visible.map(([k, v]) => `<tr><td style="color:#6b7280;padding:4px 12px 4px 0">${esc(k)}</td><td style="color:#111827">${esc(v)}</td></tr>`).join('')}
<tr><td colspan="2" style="padding-top:16px"><a href="${esc(webUrl)}" style="color:#2563eb">Open Gebi</a></td></tr>
</table></body></html>`;
  return { subject, text, html };
}
