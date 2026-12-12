import { forwardRef, Inject, Injectable, Logger } from '@nestjs/common';
import type { Channel, DeliveryStatus, Prisma, Role, Transaction } from '@prisma/client';
import { ENV, type Env } from '../config/env.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { JobsService } from '../jobs/jobs.service.ts';
import { PresenceService } from '../realtime/presence.service.ts';
import { RealtimePublisher } from '../realtime/realtime.publisher.ts';
import { RulesService } from '../rules/rules.service.ts';
import { isManager } from '../shops/shop-access.service.ts';
import {
  accessAllows,
  inQuietHours,
  memberAccess,
  renderSmsTemplate,
  resolveShopSettings,
  ruleMatches,
  ShareRule,
} from '../shops/shop-domain.ts';
import { toTransactionView, TransactionView } from '../transactions/transaction-view.ts';
import { EmailService } from './email.service.ts';
import { emailContent, pushPayload } from './messages.ts';
import { PushService } from './push.service.ts';
import { SmsGatewayService } from './sms/sms-gateway.service.ts';
import { deliveryTotal } from '../ops/metrics.ts';

const RANK: Record<DeliveryStatus, number> = {
  PENDING: 0,
  SKIPPED: 0,
  FAILED: 0,
  CANCELLED: 0,
  SENT: 1,
  DELIVERED: 2,
  SEEN: 3,
};

interface Recipient {
  userId: string;
  role: Role;
  /** The member's own rule narrowed by the shop's sharing policy. */
  rule: ShareRule;
  /** Fields shown in this member's notifications: their own choice, within the shop policy. */
  fields: ShareRule['fields'] | null;
  phone: string;
  email: string | null;
  fullName: string;
}

/**
 * Delivery orchestration (docs/api-contract.md §7):
 * t0 realtime + push in parallel → (no DELIVERED ack after smsAfterSeconds) SMS → (no SEEN after
 * emailAfterSeconds) email. Every step re-checks DB state, so retries and duplicate jobs are harmless.
 */
@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimePublisher) private readonly rt: RealtimePublisher,
    @Inject(PresenceService) private readonly presence: PresenceService,
    @Inject(PushService) private readonly push: PushService,
    @Inject(EmailService) private readonly email: EmailService,
    @Inject(SmsGatewayService) private readonly sms: SmsGatewayService,
    @Inject(RulesService) private readonly rules: RulesService,
    @Inject(forwardRef(() => JobsService)) private readonly jobs: JobsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // ---------------------------------------------------------------------------------------------
  async fanout(transactionId: string): Promise<void> {
    const tx = await this.prisma.transaction.findUnique({ where: { id: transactionId }, include: { shop: true } });
    if (!tx || tx.fanoutAt || tx.shop.deletedAt) return;
    const settings = resolveShopSettings(tx.shop.settings);
    const recipients = await this.recipients(tx);
    const online = await this.presence.onlineMap(recipients.map((r) => r.userId));
    const existingSms = new Set(
      (await this.prisma.delivery.findMany({ where: { transactionId: tx.id, channel: 'SMS' }, select: { userId: true } })).map((d) => d.userId),
    );

    for (const r of recipients) {
      try {
        const view = this.viewFor(tx, r);
        const isOnline = online.get(r.userId) ?? false;
        let pushable = false;

        if (r.rule.channels.REALTIME) {
          const d = await this.upsertDelivery(tx.id, r.userId, 'REALTIME', isOnline ? 'SENT' : 'SKIPPED');
          if (d.created) await this.rt.toUser(r.userId, 'transaction.new', { deliveryId: d.id, transaction: view });
        }
        if (r.rule.channels.PUSH) {
          const devices = await this.push.pushDevicesOf(r.userId, tx.deviceId);
          if (devices.length) {
            pushable = true;
            const d = await this.upsertDelivery(tx.id, r.userId, 'PUSH', 'PENDING');
            if (d.created) {
              const out = await this.push.sendToUser(r.userId, pushPayload(view, d.id), tx.deviceId);
              await this.prisma.delivery.update({
                where: { id: d.id },
                data: {
                  status: out.sent > 0 ? 'SENT' : 'FAILED',
                  sentAt: out.sent > 0 ? new Date() : undefined,
                  attempts: 1,
                  error: out.errors.join('; ').slice(0, 500) || null,
                  provider: 'PUSH',
                },
              });
              pushable = out.sent > 0;
            }
          }
        }

        const smsWanted = r.rule.channels.SMS && settings.smsFallback.mode !== 'OFF' && !existingSms.has(r.userId);
        if (smsWanted) {
          const immediate = !isOnline && !pushable && settings.escalation.smsImmediatelyWhenOffline;
          await this.jobs.escalate(tx.id, r.userId, 'SMS', immediate ? 0 : settings.escalation.smsAfterSeconds * 1000);
        }
        if (r.rule.channels.EMAIL && (r.rule.email ?? r.email)) {
          await this.jobs.escalate(tx.id, r.userId, 'EMAIL', settings.escalation.emailAfterSeconds * 1000);
        }
      } catch (e) {
        this.logger.error(`fanout ${tx.id} → ${r.userId} failed: ${(e as Error).message}`);
      }
    }
    await this.prisma.transaction.update({ where: { id: tx.id }, data: { fanoutAt: new Date() } });
  }

  async escalate(transactionId: string, userId: string, stage: 'SMS' | 'EMAIL'): Promise<void> {
    const tx = await this.prisma.transaction.findUnique({ where: { id: transactionId }, include: { shop: true } });
    if (!tx) return;
    const deliveries = await this.prisma.delivery.findMany({ where: { transactionId, userId } });
    const best = Math.max(0, ...deliveries.map((d) => RANK[d.status]));
    if (stage === 'SMS' && best >= RANK.DELIVERED) return;
    if (stage === 'EMAIL' && best >= RANK.SEEN) return;
    if (deliveries.some((d) => d.channel === stage && d.status !== 'FAILED')) return;

    const recipient = (await this.recipients(tx)).find((r) => r.userId === userId);
    if (!recipient) return; // removed from shop / rule changed since t0
    const settings = resolveShopSettings(tx.shop.settings);
    if (inQuietHours(recipient.rule, new Date(), settings.timezone)) {
      await this.upsertDelivery(transactionId, userId, stage, 'SKIPPED', 'Quiet hours');
      return;
    }
    const view = this.viewFor(tx, recipient);

    if (stage === 'SMS') {
      const to = recipient.rule.smsPhone ?? recipient.phone;
      const text = renderSmsTemplate(settings.smsTemplate, {
        ...view,
        providerShort: this.rules.provider(tx.provider)?.shortName ?? tx.provider,
        verificationStatus: view.verification.status,
        occurredAt: tx.occurredAt,
        timezone: settings.timezone,
        shopName: tx.shop.name,
      });
      const d = await this.upsertDelivery(transactionId, userId, 'SMS', 'PENDING');
      if (!d.created && d.status !== 'FAILED' && d.status !== 'PENDING') return;
      await this.sms.sendForDelivery(d.id, tx.shopId, to, text, settings);
      return;
    }

    const to = recipient.rule.email ?? recipient.email;
    if (!to || !(await this.email.enabled())) return;
    const d = await this.upsertDelivery(transactionId, userId, 'EMAIL', 'PENDING');
    if (!d.created && d.status !== 'FAILED') return;
    const content = emailContent(view, this.env.PUBLIC_BASE_URL);
    const r = await this.email.send(to, content.subject, content.text, content.html);
    await this.prisma.delivery.update({
      where: { id: d.id },
      data: {
        status: r.ok ? 'SENT' : 'FAILED',
        target: to,
        provider: 'SMTP',
        externalId: r.id,
        error: r.error ?? null,
        sentAt: r.ok ? new Date() : undefined,
        attempts: { increment: 1 },
      },
    });
  }

  /** Client acknowledgements (socket `ack` or POST /deliveries/ack). Status only ever moves forward. */
  async ack(
    userId: string,
    acks: Array<{ deliveryId?: string; transactionId?: string; state: 'DELIVERED' | 'SEEN'; channel?: Channel }>,
  ): Promise<void> {
    const now = new Date();
    for (const a of acks) {
      const lower: DeliveryStatus[] =
        a.state === 'SEEN' ? ['PENDING', 'SKIPPED', 'FAILED', 'SENT', 'DELIVERED'] : ['PENDING', 'SKIPPED', 'FAILED', 'SENT'];
      const data: Prisma.DeliveryUpdateManyMutationInput =
        a.state === 'SEEN' ? { status: 'SEEN', seenAt: now, deliveredAt: now } : { status: 'DELIVERED', deliveredAt: now };
      if (a.deliveryId) {
        const d = await this.prisma.delivery.findFirst({ where: { id: a.deliveryId, userId }, select: { transactionId: true } });
        if (!d) continue;
        await this.prisma.delivery.updateMany({ where: { id: a.deliveryId, userId, status: { in: lower } }, data });
        // Any channel reaching the user satisfies the escalation ladder for the whole transaction.
        await this.prisma.delivery.updateMany({
          where: { transactionId: d.transactionId, userId, channel: { in: ['REALTIME', 'PUSH'] }, status: { in: lower } },
          data,
        });
      } else if (a.transactionId) {
        const exists = await this.prisma.delivery.count({ where: { transactionId: a.transactionId, userId } });
        if (exists === 0) {
          // Seen via list/feed before any delivery row existed (e.g. fanout still queued).
          const member = await this.prisma.transaction.findFirst({
            where: { id: a.transactionId, shop: { members: { some: { userId, status: 'ACTIVE' } } } },
            select: { id: true },
          });
          if (member) await this.upsertDelivery(a.transactionId, userId, a.channel ?? 'REALTIME', a.state === 'SEEN' ? 'SEEN' : 'DELIVERED');
          continue;
        }
        await this.prisma.delivery.updateMany({
          where: { transactionId: a.transactionId, userId, channel: { in: ['REALTIME', 'PUSH'] }, status: { in: lower } },
          data,
        });
      }
    }
  }

  /** Broadcast a changed transaction (e.g. verification finished) to everyone who can see it. */
  async notifyUpdated(transactionId: string): Promise<void> {
    const tx = await this.prisma.transaction.findUnique({ where: { id: transactionId }, include: { shop: true } });
    if (!tx) return;
    for (const r of await this.recipients(tx, true)) {
      await this.rt.toUser(r.userId, 'transaction.updated', { transaction: this.viewFor(tx, r) });
    }
  }

  // ---------------------------------------------------------------------------------------------
  /**
   * Active members whose rule (narrowed by the shop's sharing policy) matches this transaction.
   * `visibleOnly`: everyone who may SEE it (updates), whether or not they asked to be notified.
   */
  async recipients(tx: Transaction & { shop: { name: string; settings: Prisma.JsonValue } }, visibleOnly = false): Promise<Recipient[]> {
    const members = await this.prisma.shopMember.findMany({
      where: { shopId: tx.shopId, status: 'ACTIVE' },
      include: { user: { select: { id: true, phone: true, email: true, fullName: true, disabledAt: true } } },
    });
    const policy = resolveShopSettings(tx.shop.settings).sharing;
    const spoof = tx.flags.includes('SPOOF_SUSPECT');
    const subject = { direction: tx.direction, amount: tx.amount.toFixed(2), provider: tx.provider, accountId: tx.accountId, spoof };
    const out: Recipient[] = [];
    for (const m of members) {
      if (m.user.disabledAt) continue;
      const access = memberAccess(m.role, m.rule, policy);
      if (!accessAllows(access, subject)) continue; // the shop policy (or a staff rule) hides it from this member
      if (spoof && !isManager(m.role)) continue; // never alarm staff with suspected fakes
      const wanted = isManager(m.role) && visibleOnly ? true : ruleMatches(visibleOnly ? { ...access.rule, enabled: true } : access.rule, subject);
      if (!wanted) continue;
      out.push({ userId: m.userId, role: m.role, rule: access.rule, fields: access.rule.fields, phone: m.user.phone, email: m.user.email, fullName: m.user.fullName });
    }
    return out;
  }

  private viewFor(tx: Transaction & { shop: { name: string } }, r: Recipient): TransactionView {
    return toTransactionView(tx, {
      role: r.role,
      fields: r.fields,
      shopName: tx.shop.name,
      providerShort: this.rules.provider(tx.provider)?.shortName,
    });
  }

  private async upsertDelivery(
    transactionId: string,
    userId: string,
    channel: Channel,
    status: DeliveryStatus,
    error?: string,
  ): Promise<{ id: string; created: boolean; status: DeliveryStatus }> {
    const existing = await this.prisma.delivery.findUnique({ where: { transactionId_userId_channel: { transactionId, userId, channel } } });
    if (existing) return { id: existing.id, created: false, status: existing.status };
    try {
      const d = await this.prisma.delivery.create({
        data: {
          transactionId,
          userId,
          channel,
          status,
          error: error ?? null,
          sentAt: status === 'SENT' ? new Date() : null,
          seenAt: status === 'SEEN' ? new Date() : null,
          deliveredAt: status === 'DELIVERED' || status === 'SEEN' ? new Date() : null,
        },
      });
      deliveryTotal.inc({ channel, status: d.status });
      return { id: d.id, created: true, status: d.status };
    } catch {
      const d = await this.prisma.delivery.findUniqueOrThrow({ where: { transactionId_userId_channel: { transactionId, userId, channel } } });
      return { id: d.id, created: false, status: d.status };
    }
  }
}
