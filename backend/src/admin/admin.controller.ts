import { InjectQueue } from '@nestjs/bullmq';
import { Body, Controller, Get, Headers, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import { AdminOnly, AuthUser, CurrentUser, Public } from '../common/auth.ts';
import { badRequest, notFound, unauthenticated } from '../common/errors.ts';
import { maskPhone, safeEqual } from '../common/util.ts';
import { zBody } from '../common/zod.pipe.ts';
import { ENV, type Env } from '../config/env.ts';
import { AuditService } from '../core/audit.service.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { SystemConfigService } from '../core/system-config.service.ts';
import { Q_DELIVERY, Q_MAINTENANCE, Q_VERIFICATION } from '../jobs/jobs.service.ts';
import { PresenceService } from '../realtime/presence.service.ts';
import { PublishRelease, publishReleaseSchema, ReleasesService } from './releases.service.ts';

const uuid = new ParseUUIDPipe();
const userPatchSchema = z.object({ disabled: z.boolean().optional(), isAdmin: z.boolean().optional() }).refine((p) => Object.keys(p).length > 0, 'nothing to change');

@Controller()
export class AdminController {
  constructor(
    @Inject(SystemConfigService) private readonly config: SystemConfigService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PresenceService) private readonly presence: PresenceService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ReleasesService) private readonly releases: ReleasesService,
    @Inject(ENV) private readonly env: Env,
    @InjectQueue(Q_DELIVERY) private readonly qDelivery: Queue,
    @InjectQueue(Q_VERIFICATION) private readonly qVerification: Queue,
    @InjectQueue(Q_MAINTENANCE) private readonly qMaintenance: Queue,
  ) {}

  // ---- system configuration ---------------------------------------------------------------------
  @AdminOnly()
  @Get('admin/config')
  getConfig() {
    return this.config.getMasked();
  }

  @AdminOnly()
  @Put('admin/config')
  async putConfig(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Body must be a JSON object');
    const next = await this.config.update(body, u.id);
    await this.audit.log({ actorId: u.id, action: 'system.config.update', data: { sections: Object.keys(body) } });
    return next;
  }

  // ---- operations overview ----------------------------------------------------------------------
  @AdminOnly()
  @Get('admin/stats')
  async stats() {
    const since = new Date(Date.now() - 24 * 3_600_000);
    const [users, shops, captureDevices, tx24h, verif24h, deliv24h, sms24h, unknownTemplates] = await Promise.all([
      this.prisma.user.count({ where: { disabledAt: null } }),
      this.prisma.shop.count({ where: { deletedAt: null } }),
      this.prisma.device.findMany({ where: { captureShopId: { not: null } }, select: { id: true, lastHeartbeatAt: true, silentAlertAt: true } }),
      this.prisma.transaction.groupBy({ by: ['direction'], where: { createdAt: { gte: since } }, _count: true }),
      this.prisma.verification.groupBy({ by: ['provider', 'status'], where: { createdAt: { gte: since } }, _count: true }),
      this.prisma.delivery.groupBy({ by: ['channel', 'status'], where: { createdAt: { gte: since } }, _count: true }),
      this.prisma.smsJob.groupBy({ by: ['provider', 'status'], where: { createdAt: { gte: since } }, _count: true }),
      this.prisma.unknownTemplate.count(),
    ]);
    const online = await Promise.all(captureDevices.map((d) => this.presence.isDeviceOnline(d.id)));
    const queues = Object.fromEntries(
      await Promise.all(
        [this.qDelivery, this.qVerification, this.qMaintenance].map(async (q) => [q.name, await q.getJobCounts('waiting', 'active', 'delayed', 'failed')] as const),
      ),
    );
    return {
      users,
      shops,
      captureDevices: {
        total: captureDevices.length,
        online: online.filter(Boolean).length,
        silent: captureDevices.filter((d) => d.silentAlertAt).length,
      },
      last24h: {
        transactions: Object.fromEntries(tx24h.map((r) => [r.direction, r._count])),
        verifications: verif24h.map((r) => ({ provider: r.provider, status: r.status, count: r._count })),
        deliveries: deliv24h.map((r) => ({ channel: r.channel, status: r.status, count: r._count })),
        sms: sms24h.map((r) => ({ provider: r.provider, status: r.status, count: r._count })),
      },
      unknownTemplates,
      queues,
    };
  }

  // ---- users --------------------------------------------------------------------------------------
  @AdminOnly()
  @Get('admin/users')
  async users(@Query('q') q?: string, @Query('limit') limit?: string) {
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const term = q?.trim();
    const rows = await this.prisma.user.findMany({
      where: term
        ? { OR: [{ fullName: { contains: term, mode: 'insensitive' } }, { username: { startsWith: term.toLowerCase() } }, { phone: { contains: term.replace(/\D/g, '') || term } }] }
        : {},
      orderBy: { createdAt: 'desc' },
      take,
      select: { id: true, fullName: true, username: true, phone: true, email: true, isAdmin: true, disabledAt: true, createdAt: true, _count: { select: { memberships: true, devices: true } } },
    });
    return rows.map(({ _count, phone, ...u }) => ({ ...u, phone: maskPhone(phone), shops: _count.memberships, devices: _count.devices }));
  }

  @AdminOnly()
  @Patch('admin/users/:id')
  async patchUser(@CurrentUser() actor: AuthUser, @Param('id', uuid) id: string, @Body(zBody(userPatchSchema)) body: z.infer<typeof userPatchSchema>) {
    if (id === actor.id) throw badRequest('You cannot change your own admin status or disable yourself');
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!user) throw notFound('User');
    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        ...(body.disabled === undefined ? {} : { disabledAt: body.disabled ? new Date() : null }),
        ...(body.isAdmin === undefined ? {} : { isAdmin: body.isAdmin }),
      },
      select: { id: true, isAdmin: true, disabledAt: true },
    });
    if (body.disabled) await this.prisma.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.log({ actorId: actor.id, action: 'admin.user.update', entity: 'User', entityId: id, data: body });
    return updated;
  }

  // ---- self-hosted app updates ------------------------------------------------------------------
  @Public()
  @Get('app/android/latest')
  latestAndroid() {
    return this.releases.latest();
  }

  @AdminOnly()
  @Get('admin/app/android')
  androidReleases() {
    return this.releases.list();
  }

  @AdminOnly()
  @Post('admin/app/android')
  publishAndroid(@CurrentUser() u: AuthUser, @Body(zBody(publishReleaseSchema)) body: PublishRelease) {
    return this.releases.publish(body, u.id);
  }

  /** CI entry point: authenticated by RELEASE_PUBLISH_TOKEN instead of a user session. */
  @Public()
  @Post('app/android/releases')
  publishFromCi(@Headers('x-release-token') token: string | undefined, @Body(zBody(publishReleaseSchema)) body: PublishRelease) {
    const expected = this.env.RELEASE_PUBLISH_TOKEN;
    if (!expected || !token || !safeEqual(token, expected)) throw unauthenticated('Invalid release token');
    return this.releases.publish(body, null);
  }
}
