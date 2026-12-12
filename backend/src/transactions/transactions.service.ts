import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, type Role, type Transaction } from '@prisma/client';
import { createHash } from 'node:crypto';
import { AppError, forbidden, notFound } from '../common/errors.ts';
import { decodeCursor } from '../common/util.ts';
import { AuditService } from '../core/audit.service.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { ExpectedPaymentsService } from '../expected/expected-payments.service.ts';
import { JobsService } from '../jobs/jobs.service.ts';
import { RulesService } from '../rules/rules.service.ts';
import { isManager, ShopAccessService } from '../shops/shop-access.service.ts';
import { accessAllows, MemberAccess, memberAccess, resolveShopSettings } from '../shops/shop-domain.ts';
import { IngestInput, ingestSchema, ListQuery } from './ingest.schema.ts';
import { toTransactionView, TransactionView } from './transaction-view.ts';
import type { z } from 'zod';
import type { manualSchema } from './ingest.schema.ts';
import { ingestTotal } from '../ops/metrics.ts';

export interface IngestResult {
  id: string;
  duplicate: boolean;
  verificationStatus: string;
  flags: string[];
}

@Injectable()
export class TransactionsService {
  private readonly logger = new Logger(TransactionsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ShopAccessService) private readonly access: ShopAccessService,
    @Inject(RulesService) private readonly rules: RulesService,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(ExpectedPaymentsService) private readonly expected: ExpectedPaymentsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // Ingest (capture phone → server)
  // ---------------------------------------------------------------------------------------------
  async ingest(shopId: string, userId: string, input: IngestInput): Promise<IngestResult> {
    await this.access.requireManager(shopId, userId);
    const device = await this.prisma.device.findUnique({ where: { id: input.deviceId } });
    if (!device || device.userId !== userId) throw forbidden('Unknown capture device');
    if (device.captureShopId !== shopId) throw forbidden('This device is not the capture device for this shop');

    const shop = await this.prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    const settings = resolveShopSettings(shop.settings);
    const provider = this.rules.provider(input.provider);
    const dedupeKey = dedupeKeyFor(input);

    const existing = await this.prisma.transaction.findUnique({ where: { shopId_dedupeKey: { shopId, dedupeKey } } });
    if (existing) {
      // A retried upload may carry SMS the phone sent while offline since the first attempt.
      await this.recordDeviceDeliveries(this.prisma, shopId, existing.id, input.deviceDeliveries);
      return this.result(existing, true);
    }

    const flags = new Set<string>(input.deviceFlags);
    const engine = await this.rules.getEngine();
    const senderIsPersonal = engine.isPersonalSender(input.sender);
    if (senderIsPersonal && settings.fraud.rejectNumericSenders) flags.add('SPOOF_SUSPECT');
    if (!provider && input.provider !== 'custom') flags.add('UNKNOWN_FORMAT');
    const lagMs = input.receivedAt.getTime() - input.occurredAt.getTime();
    if (lagMs > settings.capture.lateCaptureMinutes * 60_000) flags.add('LATE_CAPTURE');
    if (input.reference && settings.fraud.flagDuplicateReference) {
      const reused = await this.prisma.transaction.findFirst({
        where: { provider: input.provider, reference: input.reference, direction: input.direction, shopId: { not: shopId } },
        select: { id: true },
      });
      if (reused) flags.add('DUPLICATE_REFERENCE');
    }

    const account = await this.matchAccount(shopId, input.provider, input.accountSuffix ?? null);
    const verifier = provider?.verifier ?? null;
    const shouldVerify = settings.verification.auto && !!verifier && !flags.has('SPOOF_SUSPECT');

    let tx: Transaction;
    try {
      tx = await this.prisma.$transaction(async (db) => {
        const created = await db.transaction.create({
          data: {
            shopId,
            deviceId: device.id,
            accountId: account?.id ?? null,
            clientId: input.clientId,
            provider: input.provider,
            providerName: provider?.displayName ?? (input.provider === 'cash' ? 'Cash' : input.provider),
            direction: input.direction,
            type: input.type,
            amount: input.amount,
            currency: input.currency,
            fee: input.fee ?? null,
            balance: input.balance ?? null,
            counterparty: input.counterparty ?? null,
            counterpartyAccount: input.counterpartyAccount ?? null,
            reference: input.reference ?? null,
            receiptUrl: input.receiptUrl ?? null,
            reason: input.reason ?? null,
            accountSuffix: input.accountSuffix ?? null,
            occurredAt: input.occurredAt,
            receivedAt: input.receivedAt,
            sender: input.sender,
            simSlot: input.simSlot ?? null,
            rawBody: settings.capture.storeRawSms ? (input.rawBody ?? null) : null,
            parseSource: input.parse.source,
            ruleVersion: input.parse.ruleVersion ?? null,
            patternId: input.parse.patternId ?? null,
            confidence: input.parse.confidence ?? null,
            dedupeKey,
            flags: [...flags],
            verificationStatus: shouldVerify ? 'PENDING' : verifier ? 'SKIPPED' : 'UNSUPPORTED',
          },
        });
        await this.recordDeviceDeliveries(db, shopId, created.id, input.deviceDeliveries);
        await db.device.update({ where: { id: device.id }, data: { lastIngestAt: new Date(), lastSeenAt: new Date() } });
        return created;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const dup = await this.prisma.transaction.findUniqueOrThrow({ where: { shopId_dedupeKey: { shopId, dedupeKey } } });
        await this.recordDeviceDeliveries(this.prisma, shopId, dup.id, input.deviceDeliveries);
        return this.result(dup, true);
      }
      throw e;
    }

    // After commit: side effects. Sweepers recover anything lost here (fanoutAt stays null).
    if (shouldVerify) await this.jobs.verify(tx.id, settings.verification.requireForNotify);
    if (!(shouldVerify && settings.verification.requireForNotify)) await this.jobs.fanout(tx.id);
    if (tx.direction === 'CREDIT' && !flags.has('SPOOF_SUSPECT')) await this.expected.tryMatch(tx).catch((e) => this.logger.warn(`expected match failed: ${e}`));
    return this.result(tx, false);
  }

  async ingestBatch(shopId: string, userId: string, items: unknown[]) {
    const results = [];
    for (const raw of items) {
      const parsed = ingestSchema.safeParse(raw);
      const clientId = (raw as { clientId?: string })?.clientId ?? null;
      if (!parsed.success) {
        results.push({ clientId, id: null, duplicate: false, error: parsed.error.issues[0]?.message ?? 'invalid' });
        continue;
      }
      try {
        const r = await this.ingest(shopId, userId, parsed.data);
        results.push({ clientId, ...r });
      } catch (e) {
        results.push({ clientId, id: null, duplicate: false, error: (e as Error).message });
      }
    }
    return { results };
  }

  async manual(shopId: string, userId: string, input: z.infer<typeof manualSchema>) {
    await this.access.requireManager(shopId, userId);
    const provider = this.rules.provider(input.provider);
    const occurredAt = input.occurredAt ?? new Date();
    const tx = await this.prisma.transaction.create({
      data: {
        shopId,
        provider: input.provider,
        providerName: provider?.displayName ?? (input.provider === 'cash' ? 'Cash' : input.provider),
        direction: input.direction,
        type: 'OTHER',
        amount: input.amount,
        counterparty: input.counterparty ?? null,
        reference: input.reference ?? null,
        reason: input.reason ?? null,
        occurredAt,
        receivedAt: new Date(),
        sender: 'MANUAL',
        parseSource: 'MANUAL',
        dedupeKey: `m:${createHash('sha256').update(`${userId}|${Date.now()}|${Math.random()}`).digest('hex')}`,
        verificationStatus: provider?.verifier && input.reference ? 'PENDING' : 'SKIPPED',
        createdById: userId,
      },
    });
    await this.audit.log({ actorId: userId, shopId, action: 'transaction.manual', entity: 'Transaction', entityId: tx.id });
    if (tx.verificationStatus === 'PENDING') await this.jobs.verify(tx.id);
    await this.jobs.fanout(tx.id);
    return this.viewFor(tx, userId);
  }

  // ---------------------------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------------------------
  async list(shopId: string, userId: string, q: ListQuery) {
    const member = await this.access.requireMember(shopId, userId);
    const shop = await this.prisma.shop.findUniqueOrThrow({ where: { id: shopId }, select: { name: true, settings: true } });
    const access = this.memberAccess(member.role, member.rule, shop.settings);
    const where: Prisma.TransactionWhereInput = { AND: [{ shopId }, ...this.visibilityFilter(access), ...this.queryFilter(q)] };
    const items = await this.page(where, q.cursor, q.limit);
    const views = await this.decorate(items, { access, shopName: shop.name });
    return { items: views, nextCursor: items.length === q.limit ? views[views.length - 1]?.cursor ?? null : null };
  }

  async get(shopId: string, id: string, userId: string) {
    const member = await this.access.requireMember(shopId, userId);
    const tx = await this.prisma.transaction.findFirst({ where: { id, shopId } });
    if (!tx) throw notFound('Transaction');
    const shop = await this.prisma.shop.findUniqueOrThrow({ where: { id: shopId }, select: { name: true, settings: true } });
    const access = this.memberAccess(member.role, member.rule, shop.settings);
    if (!this.visible(access, tx)) throw notFound('Transaction');
    const [view] = await this.decorate([tx], { access, shopName: shop.name });
    if (!isManager(member.role)) return view;
    const deliveries = await this.prisma.delivery.findMany({
      where: { transactionId: tx.id },
      include: { user: { select: { fullName: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      ...view,
      rawBody: tx.rawBody,
      sender: tx.sender,
      deliveries: deliveries.map((d) => ({
        id: d.id,
        transactionId: d.transactionId,
        userId: d.userId,
        userName: d.user.fullName,
        channel: d.channel,
        status: d.status,
        attempts: d.attempts,
        provider: d.provider,
        error: d.error,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      })),
    };
  }

  async reverify(shopId: string, id: string, userId: string) {
    await this.access.requireManager(shopId, userId);
    const tx = await this.prisma.transaction.findFirst({ where: { id, shopId } });
    if (!tx) throw notFound('Transaction');
    if (!this.rules.provider(tx.provider)?.verifier) throw new AppError('UNPROCESSABLE', 'No verifier for this provider');
    await this.prisma.transaction.update({ where: { id }, data: { verificationStatus: 'PENDING' } });
    await this.jobs.verify(id);
    return this.get(shopId, id, userId);
  }

  /** Everything visible to the user across all shops, newest first (resync after reconnect). */
  async feed(userId: string, cursor: string | undefined, limit: number) {
    const memberships = await this.prisma.shopMember.findMany({
      where: { userId, status: 'ACTIVE', shop: { deletedAt: null } },
      include: { shop: { select: { id: true, name: true, settings: true } } },
    });
    if (memberships.length === 0) return { items: [], nextCursor: null };
    const byShop = new Map(memberships.map((m) => [m.shopId, { m, access: this.memberAccess(m.role, m.rule, m.shop.settings) }]));
    const ors: Prisma.TransactionWhereInput[] = [...byShop.values()].map(({ m, access }) => ({
      AND: [{ shopId: m.shopId }, ...this.visibilityFilter(access)],
    }));
    const items = await this.page({ OR: ors }, cursor, limit);
    const views: TransactionView[] = [];
    for (const tx of items) {
      const { m, access } = byShop.get(tx.shopId)!;
      views.push(...(await this.decorate([tx], { access, shopName: m.shop.name })));
    }
    return { items: views, nextCursor: items.length === limit ? views[views.length - 1]?.cursor ?? null : null };
  }

  async stats(shopId: string, userId: string, from: Date, to: Date) {
    const member = await this.access.requireMember(shopId, userId);
    const shop = await this.prisma.shop.findUniqueOrThrow({ where: { id: shopId }, select: { settings: true } });
    const access = this.memberAccess(member.role, member.rule, shop.settings);
    const where: Prisma.TransactionWhereInput = {
      AND: [{ shopId, occurredAt: { gte: from, lt: to } }, ...this.visibilityFilter(access)],
    };
    const [byDir, byProvider, byStatus, rows] = await Promise.all([
      this.prisma.transaction.groupBy({ by: ['direction'], where, _sum: { amount: true }, _count: true }),
      this.prisma.transaction.groupBy({ by: ['provider', 'direction'], where, _sum: { amount: true }, _count: true }),
      this.prisma.transaction.groupBy({ by: ['verificationStatus'], where, _count: true }),
      this.prisma.transaction.findMany({ where, select: { occurredAt: true, amount: true, direction: true } }),
    ]);
    const sum = (d: 'CREDIT' | 'DEBIT') => byDir.find((x) => x.direction === d)?._sum.amount?.toFixed(2) ?? '0.00';
    const days = new Map<string, { date: string; credit: bigint; debit: bigint; count: number }>();
    for (const r of rows) {
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa' }).format(r.occurredAt);
      const d = days.get(date) ?? { date, credit: 0n, debit: 0n, count: 0 };
      const cents = BigInt(r.amount.mul(100).toFixed(0));
      if (r.direction === 'CREDIT') d.credit += cents;
      else d.debit += cents;
      d.count++;
      days.set(date, d);
    }
    const money = (c: bigint) => `${c / 100n}.${(c % 100n).toString().padStart(2, '0')}`;
    return {
      totals: { credit: sum('CREDIT'), debit: sum('DEBIT'), count: byDir.reduce((n, x) => n + x._count, 0) },
      byProvider: byProvider.map((p) => ({ provider: p.provider, direction: p.direction, amount: p._sum.amount?.toFixed(2) ?? '0.00', count: p._count })),
      byDay: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({ date: d.date, credit: money(d.credit), debit: money(d.debit), count: d.count })),
      verification: Object.fromEntries(byStatus.map((s) => [s.verificationStatus, s._count])),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------------------------------
  /** The member's own rule narrowed by the shop's sharing policy (owners are exempt). */
  memberAccess(role: Role, storedRule: unknown, shopSettings: unknown): MemberAccess {
    return memberAccess(role, storedRule, resolveShopSettings(shopSettings).sharing);
  }

  /** Owners see everything; managers what the shop policy allows; staff their rule within it, never spoof-suspect items. */
  visibilityFilter(access: MemberAccess): Prisma.TransactionWhereInput[] {
    const f: Prisma.TransactionWhereInput[] = [];
    if (access.hideSpoof) f.push({ NOT: { flags: { has: 'SPOOF_SUSPECT' } } });
    const rule = access.limit;
    if (!rule) return f;
    if (!rule.enabled) return [{ id: { equals: '00000000-0000-0000-0000-000000000000' } }];
    f.push({ direction: { in: rule.directions } });
    if (rule.minAmount) f.push({ amount: { gte: rule.minAmount } });
    if (rule.maxAmount) f.push({ amount: { lte: rule.maxAmount } });
    if (rule.providers.length) f.push({ provider: { in: rule.providers } });
    if (rule.accountIds.length) f.push({ accountId: { in: rule.accountIds } });
    return f;
  }

  visible(access: MemberAccess, tx: Transaction): boolean {
    return accessAllows(access, {
      direction: tx.direction,
      amount: tx.amount.toFixed(2),
      provider: tx.provider,
      accountId: tx.accountId,
      spoof: tx.flags.includes('SPOOF_SUSPECT'),
    });
  }

  private queryFilter(q: ListQuery): Prisma.TransactionWhereInput[] {
    const f: Prisma.TransactionWhereInput[] = [];
    if (q.direction) f.push({ direction: q.direction });
    if (q.provider) f.push({ provider: q.provider });
    if (q.status) f.push({ verificationStatus: q.status });
    if (q.from) f.push({ occurredAt: { gte: q.from } });
    if (q.to) f.push({ occurredAt: { lt: q.to } });
    if (q.minAmount) f.push({ amount: { gte: q.minAmount } });
    if (q.maxAmount) f.push({ amount: { lte: q.maxAmount } });
    if (q.q) {
      f.push({
        OR: [
          { reference: { contains: q.q, mode: 'insensitive' } },
          { counterparty: { contains: q.q, mode: 'insensitive' } },
          { reason: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    }
    return f;
  }

  private async page(where: Prisma.TransactionWhereInput, rawCursor: string | undefined, limit: number) {
    const c = decodeCursor(rawCursor);
    const cursorWhere: Prisma.TransactionWhereInput | null = c
      ? { OR: [{ createdAt: { lt: new Date(c.t) } }, { createdAt: new Date(c.t), id: { lt: c.id } }] }
      : null;
    return this.prisma.transaction.findMany({
      where: cursorWhere ? { AND: [where, cursorWhere] } : where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
  }

  async decorate(txs: Transaction[], ctx: { access: MemberAccess; shopName: string }): Promise<TransactionView[]> {
    const deviceIds = [...new Set(txs.map((t) => t.deviceId).filter((x): x is string => !!x))];
    const devices = deviceIds.length
      ? await this.prisma.device.findMany({ where: { id: { in: deviceIds } }, select: { id: true, name: true, model: true } })
      : [];
    const names = new Map(devices.map((d) => [d.id, d.name ?? d.model]));
    return txs.map((tx) =>
      toTransactionView(tx, {
        role: ctx.access.role as Role,
        fields: ctx.access.fields,
        shopName: ctx.shopName,
        providerShort: this.rules.provider(tx.provider)?.shortName,
        deviceName: tx.deviceId ? names.get(tx.deviceId) : null,
      }),
    );
  }

  async viewFor(tx: Transaction, userId: string) {
    const member = await this.access.requireMember(tx.shopId, userId);
    const shop = await this.prisma.shop.findUniqueOrThrow({ where: { id: tx.shopId }, select: { name: true, settings: true } });
    const [view] = await this.decorate([tx], { access: this.memberAccess(member.role, member.rule, shop.settings), shopName: shop.name });
    return view;
  }

  private async matchAccount(shopId: string, provider: string, suffix: string | null) {
    const accounts = await this.prisma.shopAccount.findMany({ where: { shopId, provider, active: true } });
    if (accounts.length === 0) return null;
    if (suffix) {
      const hit = accounts.find((a) => a.accountSuffix && (a.accountSuffix.endsWith(suffix) || suffix.endsWith(a.accountSuffix)));
      if (hit) return hit;
    }
    return accounts.length === 1 ? accounts[0] : null;
  }

  /**
   * SMS the capture phone already sent while offline → never SMS those recipients again.
   * Unknown users are ignored (a stale phone cache must not fail the ingest); a device-confirmed SENT
   * upgrades a server-side PENDING/SKIPPED/FAILED SMS row so escalation stops.
   */
  private async recordDeviceDeliveries(
    db: Prisma.TransactionClient,
    shopId: string,
    transactionId: string,
    deliveries: IngestInput['deviceDeliveries'],
  ): Promise<void> {
    if (!deliveries.length) return;
    const members = await db.shopMember.findMany({ where: { shopId, userId: { in: deliveries.map((d) => d.userId) } }, select: { userId: true } });
    const known = new Set(members.map((m) => m.userId));
    for (const d of deliveries) {
      if (!known.has(d.userId)) continue;
      const sent = d.status === 'SENT';
      await db.delivery.upsert({
        where: { transactionId_userId_channel: { transactionId, userId: d.userId, channel: 'SMS' } },
        create: {
          transactionId,
          userId: d.userId,
          channel: 'SMS',
          status: sent ? 'SENT' : 'FAILED',
          provider: 'DEVICE_OFFLINE',
          sentAt: sent ? d.at : null,
          error: d.error ?? null,
          attempts: 1,
        },
        update: {},
      });
      if (sent) {
        await db.delivery.updateMany({
          where: { transactionId, userId: d.userId, channel: 'SMS', status: { in: ['PENDING', 'SKIPPED', 'FAILED'] } },
          data: { status: 'SENT', provider: 'DEVICE_OFFLINE', sentAt: d.at, error: null },
        });
      }
    }
  }

  private result(tx: Transaction, duplicate: boolean): IngestResult {
    ingestTotal.inc({ provider: tx.provider, direction: tx.direction, duplicate: String(duplicate) });
    return { id: tx.id, duplicate, verificationStatus: tx.verificationStatus, flags: tx.flags };
  }
}

/** (provider, direction, reference) when a reference exists, else the device's stable clientId. */
export function dedupeKeyFor(input: Pick<IngestInput, 'provider' | 'direction' | 'reference' | 'clientId'>): string {
  if (input.reference) return `ref:${input.provider}:${input.direction}:${input.reference}`;
  return `cid:${input.clientId}`;
}
