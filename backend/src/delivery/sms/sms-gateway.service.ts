import { forwardRef, Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/prisma.service.ts';
import { SystemConfigService } from '../../core/system-config.service.ts';
import { JobsService } from '../../jobs/jobs.service.ts';
import { PresenceService } from '../../realtime/presence.service.ts';
import { RealtimePublisher } from '../../realtime/realtime.publisher.ts';
import { resolveShopSettings, ShopSettings } from '../../shops/shop-domain.ts';
import { PushService } from '../push.service.ts';
import { sendViaGateway } from './sms-providers.ts';
import { deliveryTotal } from '../../ops/metrics.ts';

const DEVICE_TIMEOUT_MS = 60_000;

/**
 * SMS fallback routing. DEVICE = the shop's capture phone sends from its own SIM (free, no sender-ID
 * registration); GATEWAY = AfroMessage/GeezSMS; DEVICE_THEN_GATEWAY = phone first, gateway if the phone
 * does not confirm within 60 s. Every attempt is an SmsJob row (audit + daily cap accounting).
 */
@Injectable()
export class SmsGatewayService {
  private readonly logger = new Logger(SmsGatewayService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SystemConfigService) private readonly config: SystemConfigService,
    @Inject(RealtimePublisher) private readonly rt: RealtimePublisher,
    @Inject(PresenceService) private readonly presence: PresenceService,
    @Inject(PushService) private readonly push: PushService,
    @Inject(forwardRef(() => JobsService)) private readonly jobs: JobsService,
  ) {}

  async sendForDelivery(deliveryId: string, shopId: string, to: string, body: string, settings: ShopSettings): Promise<void> {
    const mode = settings.smsFallback.mode;
    if (mode === 'OFF') return this.finish(deliveryId, 'SKIPPED', 'SMS fallback is off for this shop');
    if (await this.overDailyCap(shopId, settings)) return this.finish(deliveryId, 'FAILED', 'Daily SMS cap reached');

    if (mode === 'DEVICE' || mode === 'DEVICE_THEN_GATEWAY') {
      const device = await this.reachableCaptureDevice(shopId);
      if (device) {
        const job = await this.prisma.smsJob.create({ data: { shopId, deliveryId, deviceId: device.id, to, body, provider: 'DEVICE' } });
        const payload = { jobId: job.id, to, body, deliveryId };
        await this.rt.toDevice(device.id, 'device.sms.send', payload);
        if (device.pushToken) await this.push.sendToDevice(device, { type: 'device.sms.send', ...payload });
        await this.prisma.delivery.update({ where: { id: deliveryId }, data: { provider: 'DEVICE', target: to, attempts: { increment: 1 } } });
        await this.jobs.deviceSmsTimeout(job.id, DEVICE_TIMEOUT_MS);
        return;
      }
      if (mode === 'DEVICE') return this.finish(deliveryId, 'FAILED', 'Capture phone unreachable');
    }
    await this.viaGateway(deliveryId, shopId, to, body);
  }

  /** Called by the capture phone (REST) after trying to send. */
  async deviceJobResult(deviceId: string, jobId: string, status: 'SENT' | 'FAILED', error?: string): Promise<void> {
    const job = await this.prisma.smsJob.findFirst({ where: { id: jobId, deviceId } });
    if (!job) return;
    const wasPending = job.status === 'PENDING';
    await this.prisma.smsJob.update({ where: { id: jobId }, data: { status, error: error ?? null } });
    if (!wasPending || !job.deliveryId) return; // already timed out and re-routed
    if (status === 'SENT') return this.finish(job.deliveryId, 'SENT', null, 'DEVICE');
    const settings = await this.shopSettings(job.shopId);
    if (settings.smsFallback.mode === 'DEVICE_THEN_GATEWAY') return this.viaGateway(job.deliveryId, job.shopId, job.to, job.body);
    return this.finish(job.deliveryId, 'FAILED', error ?? 'Device failed to send');
  }

  /** Delayed job: phone did not confirm in time. */
  async deviceTimeout(jobId: string): Promise<void> {
    const job = await this.prisma.smsJob.findUnique({ where: { id: jobId } });
    if (!job || job.status !== 'PENDING') return;
    await this.prisma.smsJob.update({ where: { id: jobId }, data: { status: 'TIMEOUT' } });
    if (!job.deliveryId) return;
    const settings = await this.shopSettings(job.shopId);
    if (settings.smsFallback.mode === 'DEVICE_THEN_GATEWAY') return this.viaGateway(job.deliveryId, job.shopId, job.to, job.body);
    return this.finish(job.deliveryId, 'FAILED', 'Capture phone did not confirm');
  }

  private async viaGateway(deliveryId: string, shopId: string, to: string, body: string): Promise<void> {
    const cfg = (await this.config.get()).sms;
    const job = await this.prisma.smsJob.create({ data: { shopId, deliveryId, to, body, provider: cfg.provider } });
    const r = await sendViaGateway(cfg, to, body);
    await this.prisma.smsJob.update({ where: { id: job.id }, data: { status: r.ok ? 'SENT' : 'FAILED', error: r.error ?? null } });
    await this.prisma.delivery.update({
      where: { id: deliveryId },
      data: {
        status: r.ok ? 'SENT' : 'FAILED',
        provider: r.provider,
        target: to,
        externalId: r.externalId,
        error: r.error ?? null,
        sentAt: r.ok ? new Date() : undefined,
        attempts: { increment: 1 },
      },
    });
    if (!r.ok) this.logger.warn(`Gateway SMS failed (${r.provider}): ${r.error}`);
  }

  private async reachableCaptureDevice(shopId: string) {
    const devices = await this.prisma.device.findMany({
      where: { captureShopId: shopId, platform: 'ANDROID' },
      orderBy: { lastSeenAt: 'desc' },
    });
    for (const d of devices) {
      const caps = (d.capabilities ?? {}) as { smsSend?: boolean };
      if (caps.smsSend === false) continue;
      if ((await this.presence.isDeviceOnline(d.id)) || d.pushToken) return d;
    }
    return null;
  }

  private async overDailyCap(shopId: string, settings: ShopSettings): Promise<boolean> {
    const cfg = (await this.config.get()).sms;
    const cap = Math.min(settings.smsFallback.maxPerDay, cfg.defaultMaxPerShopPerDay || Number.MAX_SAFE_INTEGER);
    const used = await this.prisma.smsJob.count({
      where: { shopId, createdAt: { gte: new Date(Date.now() - 86_400_000) }, status: { in: ['PENDING', 'SENT'] } },
    });
    return used >= cap;
  }

  private async shopSettings(shopId: string): Promise<ShopSettings> {
    const shop = await this.prisma.shop.findUnique({ where: { id: shopId }, select: { settings: true } });
    return resolveShopSettings(shop?.settings);
  }

  private async finish(deliveryId: string, status: 'SENT' | 'FAILED' | 'SKIPPED', error: string | null, provider?: string): Promise<void> {
    deliveryTotal.inc({ channel: 'SMS', status });
    await this.prisma.delivery.update({
      where: { id: deliveryId },
      data: { status, error, provider, sentAt: status === 'SENT' ? new Date() : undefined },
    });
  }
}
