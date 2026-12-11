import { withinTolerance } from '../common/money.ts';
import { last4 } from './extract.ts';
import type { ReceiptData } from './types.ts';

export interface Check {
  name: 'STATUS_COMPLETED' | 'AMOUNT_MATCH' | 'RECEIVER_ACCOUNT_MATCH' | 'DATE_WINDOW' | 'REFERENCE_UNUSED';
  ok: boolean;
  detail?: string | null;
}

export interface CheckContext {
  expectedAmount?: string | null;
  tolerance?: string;
  direction?: 'CREDIT' | 'DEBIT' | null;
  /** Shop's own account suffixes for this provider (receiver side for CREDIT). */
  shopAccountSuffixes?: string[];
  occurredAt?: Date | null;
  dateWindowHours?: number;
  /** Id of another transaction / verification that already used this receipt. */
  referenceUsedBy?: string | null;
}

/** Cross-checks the bank's official record against what we expected. Pure & unit tested. */
export function runChecks(r: ReceiptData, ctx: CheckContext): Check[] {
  const checks: Check[] = [];
  if (r.status) {
    const ok = /complet|success|paid|approved|settled/i.test(r.status) && !/fail|revers|cancel|pending/i.test(r.status);
    checks.push({ name: 'STATUS_COMPLETED', ok, detail: ok ? null : `Bank status: ${r.status}` });
  }
  if (ctx.expectedAmount && r.amount) {
    const ok = withinTolerance(r.amount, ctx.expectedAmount, ctx.tolerance ?? '0.00');
    checks.push({ name: 'AMOUNT_MATCH', ok, detail: ok ? null : `Receipt ${r.amount} ≠ expected ${ctx.expectedAmount}` });
  }
  const suffixes = (ctx.shopAccountSuffixes ?? []).map(last4).filter((x): x is string => !!x);
  if (ctx.direction !== 'DEBIT' && suffixes.length && r.receiverAccount) {
    const got = last4(r.receiverAccount);
    const ok = !!got && suffixes.includes(got);
    checks.push({ name: 'RECEIVER_ACCOUNT_MATCH', ok, detail: ok ? null : `Paid to account …${got ?? '?'}, not this shop's account` });
  }
  if (ctx.occurredAt && r.date) {
    const hours = Math.abs(r.date.getTime() - ctx.occurredAt.getTime()) / 3_600_000;
    const ok = hours <= (ctx.dateWindowHours ?? 36);
    checks.push({ name: 'DATE_WINDOW', ok, detail: ok ? null : `Receipt date differs by ${Math.round(hours)} h` });
  }
  if (ctx.referenceUsedBy !== undefined) {
    checks.push({ name: 'REFERENCE_UNUSED', ok: !ctx.referenceUsedBy, detail: ctx.referenceUsedBy ? `Receipt already used (${ctx.referenceUsedBy})` : null });
  }
  return checks;
}

export const allOk = (checks: Check[]) => checks.every((c) => c.ok);
