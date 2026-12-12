import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, type ExpectedPayment, type ExpectedStatus, type Transaction } from '@prisma/client';
import { z } from 'zod';
import { forbidden, notFound } from '../common/errors.ts';
import { compareMoney, withinTolerance } from '../common/money.ts';
import { zMoney } from '../common/util.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { RealtimePublisher } from '../realtime/realtime.publisher.ts';
import { RulesService } from '../rules/rules.service.ts';
import { isManager, ShopAccessService } from '../shops/shop-access.service.ts';
import { accessAllows, memberAccess, resolveShopSettings } from '../shops/shop-domain.ts';
import { toTransactionView } from '../transactions/transaction-view.ts';

export const createExpectedSchema = z.object({
  amount: zMoney.refine((v) => compareMoney(v, '0.00') > 0, 'amount must be positive'),
  tolerance: zMoney.default('0.00'),
  provider: z.string().trim().min(1).max(40).optional(),
  note: z.string().trim().max(200).optional(),
  expiresInMinutes: z.number().int().min(1).max(24 * 60).default(30),
});
export type CreateExpected = z.infer<typeof createExpectedSchema>;

export interface ExpectedPaymentView {
  id: string;
  shopId: string;
  amount: string;
  tolerance: string;
  provider: string | null;
  note: string | null;
  status: ExpectedStatus;
  createdBy: string;
  matchedTransactionId: string | null;
  expiresAt: string;
  createdAt: string;
}

export const toExpectedView = (e: ExpectedPayment): ExpectedPaymentView => ({
  id: e.id,
  shopId: e.shopId,
  amount: e.amount.toFixed(2),
  tolerance: e.tolerance.toFixed(2),
  provider: e.provider,
  note: e.note,
  status: e.status,
  createdBy: e.createdById,
  matchedTransactionId: e.matchedTransactionId,
  expiresAt: e.expiresAt.toISOString(),
  createdAt: e.createdAt.toISOString(),
});

/**
 * "Waiting for payment": a cashier announces an amount; the first matching incoming CREDIT
 * claims it and the cashier's screen flips to PAID in real time.
 */
@Injectable()
export class ExpectedPaymentsService {
  private readonly logger = new Logger(ExpectedPaymentsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ShopAccessService) private readonly access: ShopAccessService,
    @Inject(RealtimePublisher) private readonly rt: RealtimePublisher,
    @Inject(RulesService) private readonly rules: RulesService,
  ) {}

  async create(shopId: string, userId: string, body: CreateExpected): Promise<ExpectedPaymentView> {
    await this.access.requireMember(shopId, userId);
    const row = await this.prisma.expectedPayment.create({
      data: {
        shopId,
        createdById: userId,
        amount: new Prisma.Decimal(body.amount),
        tolerance: new Prisma.Decimal(body.tolerance),
        provider: body.provider ?? null,
        note: body.note ?? null,
        expiresAt: new Date(Date.now() + body.expiresInMinutes * 60_000),
      },
    });
    return toExpectedView(row);
  }

  async list(shopId: string, userId: string, status?: ExpectedStatus): Promise<ExpectedPaymentView[]> {
    await this.access.requireMember(shopId, userId);
    const rows = await this.prisma.expectedPayment.findMany({
      where: { shopId, ...(status ? { status } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map(toExpectedView);
  }

  async cancel(shopId: string, id: string, userId: string): Promise<ExpectedPaymentView> {
    const m = await this.access.requireMember(shopId, userId);
    const row = await this.prisma.expectedPayment.findFirst({ where: { id, shopId } });
    if (!row) throw notFound('Expected payment');
    if (row.createdById !== userId && !isManager(m.role)) throw forbidden('Only the creator or a manager can cancel');
    if (row.status !== 'OPEN') return toExpectedView(row);
    const updated = await this.prisma.expectedPayment.update({ where: { id }, data: { status: 'CANCELLED' } });
    return toExpectedView(updated);
  }

  /** Claims the oldest open expectation this CREDIT satisfies. Race-safe: the status flip is conditional. */
  async tryMatch(tx: Transaction): Promise<ExpectedPaymentView | null> {
    if (tx.direction !== 'CREDIT') return null;
    const amount = tx.amount.toFixed(2);
    const candidates = await this.prisma.expectedPayment.findMany({
      where: { shopId: tx.shopId, status: 'OPEN', expiresAt: { gt: new Date() }, OR: [{ provider: null }, { provider: tx.provider }] },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    for (const c of candidates) {
      if (!withinTolerance(amount, c.amount.toFixed(2), c.tolerance.toFixed(2))) continue;
      try {
        const { count } = await this.prisma.expectedPayment.updateMany({
          where: { id: c.id, status: 'OPEN' },
          data: { status: 'MATCHED', matchedTransactionId: tx.id },
        });
        if (count !== 1) continue; // someone else claimed it
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null; // tx already matched
        throw e;
      }
      const matched = toExpectedView({ ...c, status: 'MATCHED', matchedTransactionId: tx.id });
      await this.announce(matched, c.createdById, tx).catch((e) => this.logger.warn(`expected.matched emit failed: ${e}`));
      return matched;
    }
    return null;
  }

  private async announce(expected: ExpectedPaymentView, creatorId: string, tx: Transaction) {
    const [member, shop] = await Promise.all([
      this.prisma.shopMember.findUnique({ where: { shopId_userId: { shopId: tx.shopId, userId: creatorId } } }),
      this.prisma.shop.findUnique({ where: { id: tx.shopId }, select: { name: true, settings: true } }),
    ]);
    if (!member || member.status !== 'ACTIVE') return;
    const access = memberAccess(member.role, member.rule, resolveShopSettings(shop?.settings).sharing);
    const subject = { direction: tx.direction, amount: tx.amount.toFixed(2), provider: tx.provider, accountId: tx.accountId, spoof: tx.flags.includes('SPOOF_SUSPECT') };
    // The creator asked for this payment, but the shop policy still decides which details they may see.
    const transaction = toTransactionView(tx, {
      role: member.role,
      fields: accessAllows(access, subject) ? access.rule.fields : { ...access.rule.fields, showBalance: false, showCounterparty: false, showAccount: false },
      shopName: shop?.name ?? '',
      providerShort: this.rules.provider(tx.provider)?.shortName,
    });
    await this.rt.toUser(creatorId, 'expected.matched', { expectedPayment: expected, transaction });
  }

  /** Maintenance: OPEN → EXPIRED once past expiresAt. */
  async expireDue(): Promise<number> {
    const { count } = await this.prisma.expectedPayment.updateMany({ where: { status: 'OPEN', expiresAt: { lte: new Date() } }, data: { status: 'EXPIRED' } });
    return count;
  }
}
