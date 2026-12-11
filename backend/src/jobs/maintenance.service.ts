import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { PrismaService } from '../core/prisma.service.ts';
import { SystemConfigService } from '../core/system-config.service.ts';
import { PushService } from '../delivery/push.service.ts';
import { ExpectedPaymentsService } from '../expected/expected-payments.service.ts';
import { RealtimePublisher } from '../realtime/realtime.publisher.ts';
import { MANAGE_ROLES } from '../shops/shop-access.service.ts';
import { resolveShopSettings } from '../shops/shop-domain.ts';
import { JobsService, Q_MAINTENANCE } from './jobs.service.ts';

const MIN = 60_000;
/** Fan-out normally happens within seconds; anything older was lost (enqueue failure, crash). */
const FANOUT_GRACE_MS = 2 * MIN;
/** A verification still PENDING after this is given up so notifications are not held back forever. */
const VERIFY_GIVE_UP_MS = 20 * MIN;

export const MAINTENANCE_JOBS = {
  sweep: { every: MIN },
  'expire-expected': { every: MIN },
  'capture-silence': { every: 5 * MIN },
  cleanup: { every: 60 * MIN },
} as const;
export type MaintenanceJobName = keyof typeof MAINTENANCE_JOBS;

/**
 * Self-healing sweeps that make the pipeline converge from DB state alone: lost fan-outs are
 * re-enqueued, stuck verifications released, silent capture phones reported, old rows pruned.
 */
@Injectable()
export class MaintenanceService {
  private readonly logger = new Logger(MaintenanceService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(ExpectedPaymentsService) private readonly expected: ExpectedPaymentsService,
    @Inject(RealtimePublisher) private readonly rt: RealtimePublisher,
    @Inject(PushService) private readonly push: PushService,
    @Inject(SystemConfigService) private readonly config: SystemConfigService,
    @InjectQueue(Q_MAINTENANCE) private readonly queue: Queue,
  ) {}

  /** Registers/updates the repeatable schedulers (idempotent; safe with several workers). */
  async schedule(): Promise<void> {
    const silentEvery = (await this.config.get()).capture.silentCheckIntervalMinutes * MIN;
    for (const [name, opts] of Object.entries(MAINTENANCE_JOBS)) {
      const every = name === 'capture-silence' ? silentEvery : opts.every;
      await this.queue.upsertJobScheduler(`m:${name}`, { every }, { name, opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 200 } } });
    }
  }

  async run(name: string): Promise<unknown> {
    switch (name as MaintenanceJobName) {
      case 'sweep':
        return { fanout: await this.sweepFanout(), verification: await this.releaseStuckVerifications() };
      case 'expire-expected':
        return { expired: await this.expected.expireDue() };
      case 'capture-silence':
        return { alerted: await this.captureSilence() };
      case 'cleanup':
        return this.cleanup();
      default:
        this.logger.warn(`unknown maintenance job ${name}`);
        return null;
    }
  }

  async sweepFanout(): Promise<number> {
    const now = Date.now();
    const rows = await this.prisma.transaction.findMany({
      where: {
        fanoutAt: null,
        createdAt: { lt: new Date(now - FANOUT_GRACE_MS), gt: new Date(now - 24 * 60 * MIN) },
        verificationStatus: { not: 'PENDING' },
      },
      select: { id: true },
      take: 500,
    });
    for (const r of rows) await this.jobs.fanout(r.id);
    return rows.length;
  }

  async releaseStuckVerifications(): Promise<number> {
    const stuck = await this.prisma.transaction.findMany({
      where: { verificationStatus: 'PENDING', createdAt: { lt: new Date(Date.now() - VERIFY_GIVE_UP_MS) } },
      select: { id: true },
      take: 500,
    });
    if (!stuck.length) return 0;
    const verification = { error: 'Verification did not finish in time' } as Prisma.InputJsonValue;
    await this.prisma.transaction.updateMany({
      where: { id: { in: stuck.map((s) => s.id) }, verificationStatus: 'PENDING' },
      data: { verificationStatus: 'ERROR', verifiedAt: new Date(), verification },
    });
    // fanoutAt is still null for shops that hold notifications until verified; the next sweep sends them.
    return stuck.length;
  }

  /** Alerts managers once when a capture phone stops checking in (dead battery, app killed by the OEM). */
  async captureSilence(): Promise<number> {
    const floor = new Date(Date.now() - 15 * MIN);
    const devices = await this.prisma.device.findMany({
      where: {
        captureShopId: { not: null },
        silentAlertAt: null,
        OR: [{ lastHeartbeatAt: { lt: floor } }, { lastHeartbeatAt: null, createdAt: { lt: floor } }],
      },
      include: { captureShop: { select: { id: true, name: true, settings: true, deletedAt: true } } },
      take: 500,
    });
    let alerted = 0;
    for (const d of devices) {
      const shop = d.captureShop;
      if (!shop || shop.deletedAt) continue;
      const minutes = resolveShopSettings(shop.settings).capture.silentAlertMinutes;
      const last = d.lastHeartbeatAt ?? d.createdAt;
      if (Date.now() - last.getTime() < minutes * MIN) continue;
      const { count } = await this.prisma.device.updateMany({ where: { id: d.id, silentAlertAt: null }, data: { silentAlertAt: new Date() } });
      if (count !== 1) continue;
      const silentFor = Math.round((Date.now() - last.getTime()) / MIN);
      const detail = `${d.name ?? d.model ?? 'Capture phone'} has not checked in for ${silentFor} min. Payments may not be captured.`;
      const payload = { shopId: shop.id, deviceId: d.id, type: 'CAPTURE_SILENT', detail };
      const managers = await this.prisma.shopMember.findMany({ where: { shopId: shop.id, status: 'ACTIVE', role: { in: MANAGE_ROLES } }, select: { userId: true } });
      for (const m of managers) {
        await this.rt.toUser(m.userId, 'device.alert', payload);
        await this.push
          .sendToUser(m.userId, { type: 'device.alert', alertType: payload.type, shopId: shop.id, deviceId: d.id, detail, title: shop.name }, d.id)
          .catch(() => undefined);
      }
      alerted++;
    }
    return alerted;
  }

  async cleanup() {
    const days = (n: number) => new Date(Date.now() - n * 24 * 60 * MIN);
    const [tokens, sms] = await Promise.all([
      this.prisma.refreshToken.deleteMany({ where: { OR: [{ expiresAt: { lt: days(1) } }, { revokedAt: { lt: days(7) } }] } }),
      this.prisma.smsJob.deleteMany({ where: { createdAt: { lt: days(90) } } }),
    ]);
    return { refreshTokens: tokens.count, smsJobs: sms.count };
  }
}
