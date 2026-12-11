import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Device } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { ENV, type Env } from '../config/env.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { SystemConfigService } from '../core/system-config.service.ts';
import { createRequire } from 'node:module';

const requireCjs = createRequire(import.meta.url);

type Messaging = { send(msg: unknown): Promise<string> };

export interface PushOutcome {
  sent: number;
  failed: number;
  errors: string[];
}

/** FCM (Google devices) + UnifiedPush (self-hosted ntfy etc., for phones without Play Services). */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private messaging: Messaging | null | undefined;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SystemConfigService) private readonly config: SystemConfigService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async pushDevicesOf(userId: string, excludeDeviceId?: string | null): Promise<Device[]> {
    return this.prisma.device.findMany({
      where: { userId, pushToken: { not: null }, pushProvider: { in: ['FCM', 'UNIFIEDPUSH'] }, ...(excludeDeviceId ? { id: { not: excludeDeviceId } } : {}) },
    });
  }

  async sendToUser(userId: string, data: Record<string, string>, excludeDeviceId?: string | null): Promise<PushOutcome> {
    const devices = await this.pushDevicesOf(userId, excludeDeviceId);
    const out: PushOutcome = { sent: 0, failed: 0, errors: [] };
    for (const d of devices) {
      const r = await this.sendToDevice(d, data);
      if (r.ok) out.sent++;
      else {
        out.failed++;
        if (r.error) out.errors.push(r.error);
      }
    }
    return out;
  }

  async sendToDevice(device: Device, data: Record<string, string>): Promise<{ ok: boolean; error?: string }> {
    if (!device.pushToken) return { ok: false, error: 'no push token' };
    const cfg = (await this.config.get()).push;
    if (device.pushProvider === 'FCM') {
      if (!cfg.fcmEnabled) return { ok: false, error: 'FCM disabled' };
      const messaging = this.fcm();
      if (!messaging) return { ok: false, error: 'FCM not configured' };
      try {
        await messaging.send({ token: device.pushToken, data, android: { priority: 'high', ttl: 3_600_000 } });
        return { ok: true };
      } catch (e) {
        const code = (e as { code?: string }).code ?? '';
        if (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token') || code.includes('invalid-argument')) {
          await this.prisma.device.update({ where: { id: device.id }, data: { pushToken: null, pushProvider: 'NONE' } });
        }
        return { ok: false, error: `FCM ${code || (e as Error).message}` };
      }
    }
    if (device.pushProvider === 'UNIFIEDPUSH') {
      if (!cfg.unifiedPushEnabled) return { ok: false, error: 'UnifiedPush disabled' };
      if (!isAllowedEndpoint(device.pushToken, cfg.unifiedPushAllowedHosts)) return { ok: false, error: 'UnifiedPush endpoint not allowed' };
      try {
        const res = await fetch(device.pushToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Priority: 'high' },
          body: JSON.stringify(data),
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 404 || res.status === 410) {
          await this.prisma.device.update({ where: { id: device.id }, data: { pushToken: null, pushProvider: 'NONE' } });
        }
        return res.ok ? { ok: true } : { ok: false, error: `UnifiedPush HTTP ${res.status}` };
      } catch (e) {
        return { ok: false, error: `UnifiedPush ${(e as Error).message}` };
      }
    }
    return { ok: false, error: `unsupported provider ${device.pushProvider}` };
  }

  private fcm(): Messaging | null {
    if (this.messaging !== undefined) return this.messaging;
    const file = this.env.FIREBASE_SERVICE_ACCOUNT_FILE;
    if (!file) return (this.messaging = null);
    try {
      // firebase-admin is loaded lazily: most self-hosted installs use UnifiedPush or realtime only.
      const { initializeApp, cert, getApps } = requireCjs('firebase-admin/app') as typeof import('firebase-admin/app');
      const { getMessaging } = requireCjs('firebase-admin/messaging') as typeof import('firebase-admin/messaging');
      const app = getApps()[0] ?? initializeApp({ credential: cert(JSON.parse(readFileSync(file, 'utf8'))) });
      this.messaging = getMessaging(app) as unknown as Messaging;
      this.logger.log('FCM initialized');
    } catch (e) {
      this.logger.error(`FCM init failed: ${(e as Error).message}`);
      this.messaging = null;
    }
    return this.messaging;
  }
}

/** https only, host on the allowlist, never IP literals / localhost (SSRF protection). */
export function isAllowedEndpoint(url: string, allowedHosts: string[]): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (isIP(host) || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    return allowedHosts.some((h) => host === h.toLowerCase() || host.endsWith(`.${h.toLowerCase()}`));
  } catch {
    return false;
  }
}
