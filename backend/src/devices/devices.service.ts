import { Inject, Injectable } from '@nestjs/common';
import type { Device } from '@prisma/client';
import { z } from 'zod';
import { forbidden, notFound } from '../common/errors.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { RulesService } from '../rules/rules.service.ts';
import { ShopAccessService } from '../shops/shop-access.service.ts';

export const deviceHealthSchema = z
  .object({
    smsPermission: z.boolean().optional(),
    notificationPermission: z.boolean().optional(),
    batteryOptimizationIgnored: z.boolean().optional(),
    notificationListener: z.boolean().optional(),
    lastSmsAt: z.string().datetime().nullable().optional(),
    pendingOutbox: z.number().int().min(0).optional(),
    simCount: z.number().int().min(0).max(8).optional(),
    oem: z.string().max(40).optional(),
    appVersion: z.string().max(40).optional(),
    appVersionCode: z.number().int().optional(),
    /**
     * Banks the phone sends (chosen on the phone; the others never leave it). null = every bank.
     * Display only: the server cannot change it. Absent on apps that predate the setting.
     */
    uploadProviders: z.array(z.string().min(1).max(40)).max(200).nullable().optional(),
  })
  .strict();

export const registerDeviceSchema = z.object({
  installationId: z.string().min(8).max(100),
  platform: z.enum(['ANDROID', 'WEB', 'IOS']),
  name: z.string().max(80).optional(),
  model: z.string().max(80).optional(),
  osVersion: z.string().max(40).optional(),
  appVersion: z.string().max(40).optional(),
  appVersionCode: z.number().int().optional(),
  pushProvider: z.enum(['FCM', 'UNIFIEDPUSH', 'WEBPUSH', 'NONE']).optional(),
  pushToken: z.string().max(4096).nullable().optional(),
  capabilities: z.object({ smsCapture: z.boolean().optional(), smsSend: z.boolean().optional() }).optional(),
});

export const updateDeviceSchema = registerDeviceSchema
  .omit({ installationId: true, platform: true })
  .extend({ captureShopId: z.string().uuid().nullable().optional() })
  .partial();

@Injectable()
export class DevicesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ShopAccessService) private readonly access: ShopAccessService,
    @Inject(RulesService) private readonly rules: RulesService,
  ) {}

  async register(userId: string, input: z.infer<typeof registerDeviceSchema>) {
    const existing = await this.prisma.device.findUnique({ where: { installationId: input.installationId } });
    const data = {
      userId,
      platform: input.platform,
      name: input.name,
      model: input.model,
      osVersion: input.osVersion,
      appVersion: input.appVersion,
      appVersionCode: input.appVersionCode,
      pushProvider: input.pushProvider ?? (input.pushToken ? 'FCM' : 'NONE'),
      pushToken: input.pushToken ?? null,
      capabilities: (input.capabilities ?? {}) as object,
      lastSeenAt: new Date(),
    } as const;
    // An installation that changes owner (logout → other user logs in) loses its capture binding.
    const device = existing
      ? await this.prisma.device.update({
          where: { id: existing.id },
          data: { ...data, captureShopId: existing.userId === userId ? existing.captureShopId : null },
        })
      : await this.prisma.device.create({ data: { ...data, installationId: input.installationId } });
    // A push token belongs to one installation only.
    if (input.pushToken) {
      await this.prisma.device.updateMany({
        where: { pushToken: input.pushToken, id: { not: device.id } },
        data: { pushToken: null, pushProvider: 'NONE' },
      });
    }
    return this.view(device);
  }

  async list(userId: string) {
    const devices = await this.prisma.device.findMany({ where: { userId }, orderBy: { lastSeenAt: 'desc' } });
    return devices.map((d) => this.view(d));
  }

  async update(userId: string, id: string, input: z.infer<typeof updateDeviceSchema>) {
    const device = await this.owned(userId, id);
    if (input.captureShopId) await this.access.requireManager(input.captureShopId, userId);
    const updated = await this.prisma.device.update({
      where: { id: device.id },
      data: {
        ...input,
        capabilities: input.capabilities ? ({ ...(device.capabilities as object), ...input.capabilities } as object) : undefined,
        pushProvider: input.pushProvider ?? (input.pushToken ? device.pushProvider === 'NONE' ? 'FCM' : device.pushProvider : undefined),
      },
    });
    return this.view(updated);
  }

  async remove(userId: string, id: string) {
    const d = await this.owned(userId, id);
    await this.prisma.device.delete({ where: { id: d.id } });
  }

  async heartbeat(userId: string, id: string, health: z.infer<typeof deviceHealthSchema>) {
    const device = await this.owned(userId, id);
    const now = new Date();
    await this.prisma.device.update({
      where: { id: device.id },
      data: {
        health: { ...(device.health as object), ...health } as object,
        lastHeartbeatAt: now,
        lastSeenAt: now,
        appVersion: health.appVersion ?? undefined,
        appVersionCode: health.appVersionCode ?? undefined,
        silentAlertAt: null,
      },
    });
    const latest = await this.prisma.appRelease.findFirst({ where: { platform: 'ANDROID' }, orderBy: { versionCode: 'desc' } });
    return { serverTime: now, ruleBundleVersion: await this.rules.latestVersion(), latestAppVersionCode: latest?.versionCode ?? null };
  }

  async shopDevices(shopId: string, userId: string) {
    await this.access.requireManager(shopId, userId);
    const devices = await this.prisma.device.findMany({
      where: { captureShopId: shopId },
      include: { user: { select: { fullName: true } } },
      orderBy: { lastSeenAt: 'desc' },
    });
    return devices.map((d) => ({ ...this.view(d), ownerName: d.user.fullName }));
  }

  async owned(userId: string, id: string): Promise<Device> {
    const d = await this.prisma.device.findUnique({ where: { id } });
    if (!d) throw notFound('Device');
    if (d.userId !== userId) throw forbidden('Not your device');
    return d;
  }

  view(d: Device) {
    return {
      id: d.id,
      installationId: d.installationId,
      platform: d.platform,
      name: d.name,
      model: d.model,
      osVersion: d.osVersion,
      appVersion: d.appVersion,
      pushProvider: d.pushProvider,
      hasPushToken: !!d.pushToken,
      captureShopId: d.captureShopId,
      capabilities: d.capabilities,
      health: d.health,
      lastSeenAt: d.lastSeenAt,
      lastHeartbeatAt: d.lastHeartbeatAt,
      lastIngestAt: d.lastIngestAt,
    };
  }
}
