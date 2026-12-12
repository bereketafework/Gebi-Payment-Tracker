import type { Role, Transaction } from '@prisma/client';
import { formatMoney } from '../common/money.ts';
import { encodeCursor } from '../common/util.ts';
import { applyFieldMask, ShareRule } from '../shops/shop-domain.ts';

export interface ViewContext {
  role: Role | null;
  /** Mask to apply; null = full view (owner/manager list views). */
  fields: ShareRule['fields'] | null;
  shopName: string;
  providerShort?: string;
  deviceName?: string | null;
}

const dec = (v: { toFixed(n: number): string } | null | undefined) => (v === null || v === undefined ? null : v.toFixed(2));

/** Builds the TransactionView of docs/api-contract.md §3.8 for one viewer. */
export function toTransactionView(tx: Transaction, ctx: ViewContext) {
  const base = {
    balance: dec(tx.balance),
    counterparty: tx.counterparty,
    counterpartyAccount: tx.counterpartyAccount,
    reason: tx.reason,
    reference: tx.reference,
    fee: dec(tx.fee),
  };
  const { tx: masked, hidden } = applyFieldMask(base, ctx.fields);
  const amount = tx.amount.toFixed(2);
  const v = (tx.verification ?? null) as Record<string, unknown> | null;
  // The other party is the payer for money in and the receiver for money out: hidden with the counterparty.
  const hideOther = !!ctx.fields && !ctx.fields.showCounterparty;
  const verification = {
    status: tx.verificationStatus,
    checkedAt: tx.verifiedAt,
    payerName: hideOther && tx.direction === 'CREDIT' ? null : ((v?.payerName as string) ?? null),
    receiverName: hideOther && tx.direction === 'DEBIT' ? null : ((v?.receiverName as string) ?? null),
    verifiedAmount: (v?.amount as string) ?? null,
    sourceUrl: ctx.fields && !ctx.fields.showReference ? null : ((v?.sourceUrl as string) ?? null),
    checks: (v?.checks as unknown[]) ?? [],
  };
  return {
    id: tx.id,
    shopId: tx.shopId,
    shopName: ctx.shopName,
    provider: tx.provider,
    providerName: tx.providerName,
    direction: tx.direction,
    type: tx.type,
    amount,
    currency: tx.currency,
    fee: masked.fee,
    counterparty: masked.counterparty,
    counterpartyAccount: masked.counterpartyAccount,
    reference: masked.reference,
    reason: masked.reason,
    balance: masked.balance,
    accountId: tx.accountId,
    occurredAt: tx.occurredAt,
    receivedAt: tx.receivedAt,
    createdAt: tx.createdAt,
    parseSource: tx.parseSource,
    ruleVersion: tx.ruleVersion,
    verification,
    flags: tx.flags,
    hidden,
    summary: summarize({ ...masked, amount, direction: tx.direction, currency: tx.currency, provider: ctx.providerShort ?? tx.providerName }),
    capturedBy: tx.deviceId ? { deviceId: tx.deviceId, deviceName: ctx.deviceName ?? null } : null,
    cursor: encodeCursor({ t: tx.createdAt.toISOString(), id: tx.id }),
  };
}

export type TransactionView = ReturnType<typeof toTransactionView>;

export function summarize(t: {
  amount: string;
  direction: 'CREDIT' | 'DEBIT';
  currency: string;
  provider: string;
  counterparty: string | null;
  reference: string | null;
}): string {
  const parts = [`${t.direction === 'CREDIT' ? '+' : '-'}${formatMoney(t.amount)} ${t.currency} ${t.provider}`];
  if (t.counterparty) parts[0] += ` ${t.direction === 'CREDIT' ? 'from' : 'to'} ${t.counterparty}`;
  if (t.reference) parts.push(`Ref ${t.reference}`);
  return parts.join(' · ');
}
