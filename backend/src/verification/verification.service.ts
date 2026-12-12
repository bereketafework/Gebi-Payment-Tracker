import { forwardRef, Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma, Verification, VerificationStatus } from '@prisma/client';
import { decodeCursor, encodeCursor, sha256Hex } from '../common/util.ts';
import { notFound } from '../common/errors.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { SystemConfigService } from '../core/system-config.service.ts';
import { DeliveryService } from '../delivery/delivery.service.ts';
import { JobsService } from '../jobs/jobs.service.ts';
import { RulesService } from '../rules/rules.service.ts';
import { isManager, ShopAccessService } from '../shops/shop-access.service.ts';
import { resolveShopSettings } from '../shops/shop-domain.ts';
import { allOk, Check, CheckContext, runChecks } from './checks.ts';
import { isMeaningful, last4, parseDocument } from './extract.ts';
import { fetchReceipt, UpstreamError } from './http.ts';
import { Adapter, ADAPTER_BY_ID, ADAPTERS, detectProvider } from './providers.ts';
import type { FetchOutcome, ProviderInfo, ReceiptData, RequestPlan, VerifyInput } from './types.ts';
import { verificationDuration, verificationTotal } from '../ops/metrics.ts';

export interface VerifyContext {
  requestedById?: string | null;
  shopId?: string | null;
  transactionId?: string | null;
  expectedAmount?: string | null;
  direction?: 'CREDIT' | 'DEBIT' | null;
  occurredAt?: Date | null;
  /** Rule-bundle provider keys whose shop accounts count as "ours" for RECEIVER_ACCOUNT_MATCH. */
  accountProviders?: string[];
}

export interface VerificationResult {
  id: string;
  status: VerificationStatus;
  provider: string;
  reference: string | null;
  amount: string | null;
  currency: string;
  payerName: string | null;
  payerAccount: string | null;
  receiverName: string | null;
  receiverAccount: string | null;
  date: string | null;
  reason: string | null;
  sourceUrl: string | null;
  receiptSha256: string | null;
  cached: boolean;
  durationMs: number | null;
  checks: Check[];
  error: string | null;
  createdAt: string;
}

/** Stored receipt: account numbers are masked before they ever reach the database. */
interface StoredReceipt extends Omit<ReceiptData, 'date'> {
  date: string | null;
}

const OUTCOME_RANK: Record<FetchOutcome, number> = { FOUND: 4, UNREACHABLE: 3, ERROR: 2, NOT_FOUND: 1, UNSUPPORTED: 0 };

/**
 * Version of the receipt readers. Cached receipts read by an older version are fetched again, so a
 * reader fix also corrects receipts that were read wrongly before (e.g. telebirr v1 read labels as values).
 */
export const RECEIPT_PARSER_VERSION = 2;

/** A receipt date outside 2015 … now+2 days is a misread (an issuer's registration date, a typo), not evidence. */
export function saneReceiptDate(d: Date | null, now = Date.now()): Date | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  return d.getUTCFullYear() >= 2015 && d.getTime() <= now + 2 * 86_400_000 ? d : null;
}

/** Ethiopian mobile numbers in their 9-digit local form (9XXXXXXXX / 7XXXXXXXX), else null. */
export function localMobile(v: string | null | undefined): string | null {
  const d = (v ?? '').replace(/\D/g, '');
  return /^(?:251|0)?([79]\d{8})$/.exec(d)?.[1] ?? null;
}

export function maskAccount(v: string | null): string | null {
  if (!v) return null;
  const tail = last4(v);
  return tail ? `****${tail}` : null;
}

/** Re-point a plan at an admin-configured origin (a bank moved hosts) and/or force a TLS mode. */
export function applyOverride(plan: RequestPlan, o?: { origin?: string; tls?: 'strict' | 'insecure' }): RequestPlan {
  if (!o) return plan;
  let url = plan.url;
  if (o.origin) {
    const from = new URL(plan.url);
    const to = new URL(o.origin);
    url = `${to.origin}${from.pathname}${from.search}`;
  }
  return { ...plan, url, tls: o.tls ?? plan.tls };
}

@Injectable()
export class VerificationService {
  private readonly logger = new Logger(VerificationService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SystemConfigService) private readonly config: SystemConfigService,
    @Inject(RulesService) private readonly rules: RulesService,
    @Inject(ShopAccessService) private readonly access: ShopAccessService,
    @Inject(forwardRef(() => DeliveryService)) private readonly delivery: DeliveryService,
    @Inject(forwardRef(() => JobsService)) private readonly jobs: JobsService,
  ) {}

  /** Adapter catalog with admin overrides applied. */
  async providers(): Promise<ProviderInfo[]> {
    const cfg = (await this.config.get()).verification;
    return ADAPTERS.map((a) => {
      const disabled = !cfg.enabled || cfg.providers[a.info.id]?.enabled === false;
      return { ...a.info, status: disabled ? 'DISABLED' : a.info.status };
    });
  }

  /** Resolves a verifier id or a rule-bundle provider key (e.g. `dashenbank` → `dashen`). */
  private adapterFor(input: VerifyInput): Adapter | null {
    if (input.provider) {
      const direct = ADAPTER_BY_ID.get(input.provider);
      if (direct) return direct;
      const verifier = this.rules.provider(input.provider)?.verifier;
      if (verifier) return ADAPTER_BY_ID.get(verifier) ?? null;
    }
    return detectProvider(input);
  }

  /** Bundle provider keys served by a verifier, for matching a shop's accounts. */
  private bundleKeysFor(verifierId: string): string[] {
    return this.rules
      .providers()
      .filter((p) => p.verifier === verifierId)
      .map((p) => p.key);
  }

  // ---------------------------------------------------------------------------------------------
  async verify(input: VerifyInput, ctx: VerifyContext = {}): Promise<VerificationResult> {
    const started = Date.now();
    const cfg = (await this.config.get()).verification;
    const adapter = this.adapterFor(input);
    const providerId = adapter?.info.id ?? input.provider ?? 'unknown';
    const save = (status: VerificationStatus, extra: Partial<Prisma.VerificationUncheckedCreateInput> = {}) =>
      this.persist(providerId, input, ctx, status, { durationMs: Date.now() - started, ...extra });

    if (!cfg.enabled) return save('SKIPPED', { error: 'Verification is disabled by the administrator' });
    if (!adapter) return save('UNSUPPORTED', { error: 'Unknown provider: pass `provider` or an official receipt link' });
    const override = cfg.providers[adapter.info.id];
    if (override?.enabled === false) return save('UNSUPPORTED', { error: `${adapter.info.name} verification is disabled` });

    // Wallet receipts keyed by a phone: someone checking their own payment is usually the wallet owner.
    if (adapter.info.requiresPhone && ctx.requestedById && !ctx.transactionId) {
      const me = await this.prisma.user.findUnique({ where: { id: ctx.requestedById }, select: { phone: true } });
      if (me?.phone) input = { ...input, phoneCandidates: [...(input.phoneCandidates ?? []), me.phone] };
    }
    const planned = adapter.plan(input);
    if ('error' in planned) return save('ERROR', { error: planned.error });
    const plans = dedupePlans(planned.map((p) => applyOverride(p, override)));

    // Cache: a receipt the bank already confirmed is immutable; checks are re-run for this context.
    let receipt: ReceiptData | null = null;
    let sourceUrl: string | null = null;
    let receiptSha256: string | null = null;
    let cached = false;
    if (cfg.cacheHours > 0) {
      const hit = await this.findCached(adapter.info.id, input.reference ?? null, plans, cfg.cacheHours);
      if (hit) {
        receipt = hit.receipt;
        sourceUrl = hit.sourceUrl;
        receiptSha256 = hit.receiptSha256;
        cached = true;
      }
    }

    let outcome: FetchOutcome = cached ? 'FOUND' : 'NOT_FOUND';
    let lastError: string | null = null;
    if (!cached) {
      for (const plan of plans) {
        const got = await this.tryPlan(adapter, plan, cfg.timeoutMs, cfg.httpProxy);
        if (got.outcome === 'FOUND') {
          receipt = got.data!;
          sourceUrl = plan.url;
          receiptSha256 = got.sha!;
          outcome = 'FOUND';
          break;
        }
        if (OUTCOME_RANK[got.outcome] > OUTCOME_RANK[outcome]) {
          outcome = got.outcome;
          lastError = got.error ?? lastError;
        }
      }
    }

    if (outcome !== 'FOUND' || !receipt) {
      const status: VerificationStatus = outcome === 'UNREACHABLE' ? 'UNREACHABLE' : outcome === 'ERROR' ? 'ERROR' : 'NOT_FOUND';
      if (status === 'UNREACHABLE' && adapter.info.status === 'GEO_RESTRICTED') {
        lastError = `${lastError ?? 'unreachable'} — ${adapter.info.name} only answers from Ethiopian networks; set an Ethiopian egress proxy if the server is abroad`;
      }
      return save(status, { error: status === 'NOT_FOUND' ? 'The bank has no receipt for this reference' : lastError });
    }

    const reference = input.reference ?? receipt.reference ?? null;
    const checks = runChecks(receipt, await this.checkContext(adapter.info.id, reference, ctx));
    return save(allOk(checks) ? 'VERIFIED' : 'MISMATCH', {
      reference,
      sourceUrl,
      receiptSha256,
      result: { receipt: storeReceipt(receipt), checks, cached, parser: RECEIPT_PARSER_VERSION } as unknown as Prisma.InputJsonValue,
    });
  }

  private async tryPlan(
    adapter: Adapter,
    plan: RequestPlan,
    timeoutMs: number,
    proxy: string | null,
  ): Promise<{ outcome: FetchOutcome; data?: ReceiptData; sha?: string; error?: string }> {
    try {
      const res = await fetchReceipt(plan, { timeoutMs, proxy });
      if (res.status === 404 || res.status === 410 || res.status === 400) return { outcome: 'NOT_FOUND' };
      if (res.status === 401 || res.status === 403 || res.status === 429 || res.status >= 500) {
        return { outcome: 'UNREACHABLE', error: `${adapter.info.name} answered HTTP ${res.status}` };
      }
      if (res.status >= 300) return { outcome: 'NOT_FOUND' }; // redirects are not followed: usually an error page
      const doc = await parseDocument(res);
      const data = await adapter.parse(doc, res);
      data.date = saneReceiptDate(data.date);
      if (!isMeaningful(data)) return { outcome: 'NOT_FOUND' };
      return { outcome: 'FOUND', data, sha: sha256Hex(res.body) };
    } catch (e) {
      if (e instanceof UpstreamError) return { outcome: e.kind, error: e.message };
      this.logger.warn(`${adapter.info.id} parse failed for ${plan.url}: ${(e as Error).message}`);
      return { outcome: 'ERROR', error: `Could not read the ${adapter.info.name} receipt` };
    }
  }

  private async findCached(provider: string, reference: string | null, plans: RequestPlan[], hours: number) {
    const or: Prisma.VerificationWhereInput[] = [{ sourceUrl: { in: plans.map((p) => p.url) } }];
    if (reference) or.push({ reference });
    const row = await this.prisma.verification.findFirst({
      where: { provider, status: { in: ['VERIFIED', 'MISMATCH'] }, createdAt: { gte: new Date(Date.now() - hours * 3_600_000) }, OR: or },
      orderBy: { createdAt: 'desc' },
    });
    const result = row?.result as { receipt?: StoredReceipt; parser?: number } | null;
    const stored = result?.receipt;
    if (!row || !stored || (result?.parser ?? 1) !== RECEIPT_PARSER_VERSION) return null;
    return { receipt: loadReceipt(stored), sourceUrl: row.sourceUrl, receiptSha256: row.receiptSha256 };
  }

  private async checkContext(verifierId: string, reference: string | null, ctx: VerifyContext): Promise<CheckContext> {
    const out: CheckContext = { expectedAmount: ctx.expectedAmount ?? null, direction: ctx.direction ?? null, occurredAt: ctx.occurredAt ?? null };
    if (!ctx.shopId) return out;
    const shop = await this.prisma.shop.findUnique({ where: { id: ctx.shopId }, select: { settings: true } });
    out.tolerance = resolveShopSettings(shop?.settings).verification.amountTolerance;
    const keys = ctx.accountProviders ?? this.bundleKeysFor(verifierId);
    const accounts = await this.prisma.shopAccount.findMany({
      where: { shopId: ctx.shopId, active: true, provider: { in: keys }, accountSuffix: { not: null } },
      select: { accountSuffix: true },
    });
    out.shopAccountSuffixes = accounts.map((a) => a.accountSuffix!);
    if (reference) out.referenceUsedBy = await this.referenceUsedBy(verifierId, reference, ctx);
    return out;
  }

  /**
   * A receipt is "used" when the same shop already accepted it: another captured transaction
   * in the same direction, or an earlier manual check (the classic "show the same screenshot twice").
   */
  private async referenceUsedBy(verifierId: string, reference: string, ctx: VerifyContext): Promise<string | null> {
    const keys = this.bundleKeysFor(verifierId);
    const otherTx = await this.prisma.transaction.findFirst({
      where: {
        reference,
        provider: { in: keys },
        direction: ctx.direction ?? 'CREDIT',
        ...(ctx.transactionId ? { id: { not: ctx.transactionId } } : { shopId: ctx.shopId! }),
      },
      select: { id: true, shopId: true },
    });
    if (otherTx && otherTx.shopId !== ctx.shopId) return `claimed by another shop's transaction`;
    if (otherTx && ctx.transactionId) return `transaction ${otherTx.id}`;
    if (ctx.transactionId) return null;
    const earlier = await this.prisma.verification.findFirst({
      where: { shopId: ctx.shopId, provider: verifierId, reference, transactionId: null, status: { in: ['VERIFIED', 'MISMATCH'] } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    return earlier ? `already checked on ${earlier.createdAt.toISOString()}` : null;
  }

  private async persist(
    provider: string,
    input: VerifyInput,
    ctx: VerifyContext,
    status: VerificationStatus,
    extra: Partial<Prisma.VerificationUncheckedCreateInput>,
  ): Promise<VerificationResult> {
    const cached = !!(extra.result as { cached?: boolean } | undefined)?.cached;
    verificationTotal.inc({ provider, status, cached: String(cached) });
    if (!cached && extra.durationMs !== undefined) verificationDuration.observe({ provider }, (extra.durationMs ?? 0) / 1000);
    const row = await this.prisma.verification.create({
      data: {
        provider,
        status,
        shopId: ctx.shopId ?? null,
        transactionId: ctx.transactionId ?? null,
        requestedById: ctx.requestedById ?? null,
        reference: input.reference ?? null,
        input: sanitizeInput(input, ctx) as Prisma.InputJsonValue,
        ...extra,
      },
    });
    return toResult(row);
  }

  // ---------------------------------------------------------------------------------------------
  /**
   * Verifies a captured transaction and records the outcome on it. Returns the status so the job
   * processor can retry transient UNREACHABLE results before giving up.
   */
  async verifyTransaction(transactionId: string, opts: { thenFanout?: boolean; final?: boolean } = {}): Promise<VerificationStatus | null> {
    const tx = await this.prisma.transaction.findUnique({ where: { id: transactionId } });
    if (!tx) return null;
    const verifier = this.rules.provider(tx.provider)?.verifier;
    let status: VerificationStatus;
    let summary: Prisma.InputJsonValue | undefined;
    if (!verifier) {
      status = 'UNSUPPORTED';
    } else {
      const account = tx.accountId ? await this.prisma.shopAccount.findUnique({ where: { id: tx.accountId } }) : null;
      const suffix = [account?.accountSuffix, tx.accountSuffix].find((s) => (s ?? '').replace(/\D/g, '').length >= 4) ?? null;
      const phones = ADAPTER_BY_ID.get(verifier)?.info.requiresPhone ? await this.walletPhones(tx, account?.accountSuffix ?? null) : [];
      const r = await this.verify(
        { provider: verifier, reference: tx.reference, receiptUrl: tx.receiptUrl, accountSuffix: suffix, phoneNumber: phones[0] ?? null, phoneCandidates: phones.slice(1) },
        {
          shopId: tx.shopId,
          transactionId: tx.id,
          expectedAmount: tx.amount.toFixed(2),
          direction: tx.direction,
          occurredAt: tx.occurredAt,
          accountProviders: [tx.provider],
        },
      );
      status = r.status;
      summary = {
        verificationId: r.id,
        amount: r.amount,
        payerName: r.payerName,
        receiverName: r.receiverName,
        receiverAccount: r.receiverAccount,
        sourceUrl: r.sourceUrl,
        checks: r.checks,
        error: r.error,
      } as unknown as Prisma.InputJsonValue;
    }
    // Transient failure with retries left: keep PENDING, let the queue back off and retry.
    if (status === 'UNREACHABLE' && !opts.final) return status;

    const updated = await this.prisma.transaction.update({
      where: { id: tx.id },
      data: { verificationStatus: status, verifiedAt: new Date(), ...(summary ? { verification: summary } : {}) },
      select: { fanoutAt: true },
    });
    if (opts.thenFanout && !updated.fanoutAt) await this.jobs.fanout(tx.id);
    else await this.delivery.notifyUpdated(tx.id);
    return status;
  }

  /**
   * Wallet receipts (CBE Birr) are keyed by a phone number. The payer's wallet comes first: for money
   * IN that is the other party (from the SMS), for money OUT it is this wallet, whose number is the shop's
   * wallet account or the capture phone owner's. Both sides are tried, because a transfer from a bank
   * account into the wallet has no payer wallet at all.
   */
  private async walletPhones(
    tx: { direction: 'CREDIT' | 'DEBIT'; counterpartyAccount: string | null; deviceId: string | null; shopId: string; provider: string },
    accountNumber: string | null,
  ): Promise<string[]> {
    const other = localMobile(tx.counterpartyAccount);
    const own: Array<string | null> = [localMobile(accountNumber)];
    const shopWallets = await this.prisma.shopAccount.findMany({
      where: { shopId: tx.shopId, provider: tx.provider, active: true, accountSuffix: { not: null } },
      select: { accountSuffix: true },
      take: 5,
    });
    own.push(...shopWallets.map((a) => localMobile(a.accountSuffix)));
    if (tx.deviceId) {
      const device = await this.prisma.device.findUnique({ where: { id: tx.deviceId }, select: { user: { select: { phone: true } } } });
      own.push(localMobile(device?.user.phone));
    }
    const ordered = tx.direction === 'CREDIT' ? [other, ...own] : [...own, other];
    return [...new Set(ordered.filter((p): p is string => !!p))];
  }

  // ---------------------------------------------------------------------------------------------
  async get(id: string, userId: string): Promise<VerificationResult> {
    const row = await this.prisma.verification.findUnique({ where: { id } });
    if (!row) throw notFound('Verification');
    if (row.requestedById !== userId) {
      if (!row.shopId) throw notFound('Verification');
      const m = await this.access.requireMember(row.shopId, userId).catch(() => null);
      if (!m) throw notFound('Verification');
    }
    return toResult(row);
  }

  async history(shopId: string, userId: string, q: { cursor?: string; limit?: number }) {
    const m = await this.access.requireMember(shopId, userId);
    const limit = Math.min(Math.max(q.limit ?? 30, 1), 100);
    const c = decodeCursor(q.cursor);
    const rows = await this.prisma.verification.findMany({
      where: {
        shopId,
        ...(isManager(m.role) ? {} : { requestedById: userId }),
        ...(c ? { OR: [{ createdAt: { lt: new Date(c.t) } }, { createdAt: new Date(c.t), id: { lt: c.id } }] } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: page.map(toResult), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }
}

// -------------------------------------------------------------------------------------------------
function dedupePlans(plans: RequestPlan[]): RequestPlan[] {
  const seen = new Set<string>();
  return plans.filter((p) => !seen.has(p.url) && !!seen.add(p.url));
}

function storeReceipt(r: ReceiptData): StoredReceipt {
  return { ...r, payerAccount: maskAccount(r.payerAccount), receiverAccount: maskAccount(r.receiverAccount), date: r.date?.toISOString() ?? null };
}

function loadReceipt(s: StoredReceipt): ReceiptData {
  return { ...s, date: s.date ? new Date(s.date) : null };
}

function sanitizeInput(input: VerifyInput, ctx: VerifyContext) {
  return {
    provider: input.provider ?? null,
    reference: input.reference ?? null,
    hasLink: !!(input.receiptUrl || input.qrData),
    accountSuffix: input.accountSuffix ? maskAccount(input.accountSuffix) : null,
    phoneNumber: input.phoneNumber ? maskAccount(input.phoneNumber) : null,
    expectedAmount: ctx.expectedAmount ?? null,
  };
}

export function toResult(row: Verification): VerificationResult {
  const res = (row.result ?? {}) as { receipt?: StoredReceipt; checks?: Check[]; cached?: boolean };
  const r = res.receipt;
  return {
    id: row.id,
    status: row.status,
    provider: row.provider,
    reference: row.reference ?? r?.reference ?? null,
    amount: r?.amount ?? null,
    currency: r?.currency ?? 'ETB',
    payerName: r?.payerName ?? null,
    payerAccount: r?.payerAccount ?? null,
    receiverName: r?.receiverName ?? null,
    receiverAccount: r?.receiverAccount ?? null,
    date: r?.date ?? null,
    reason: r?.reason ?? null,
    sourceUrl: row.sourceUrl,
    receiptSha256: row.receiptSha256,
    cached: !!res.cached,
    durationMs: row.durationMs,
    checks: res.checks ?? [],
    error: row.error,
    createdAt: row.createdAt.toISOString(),
  };
}
