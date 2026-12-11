import { Inject, Injectable } from '@nestjs/common';
import type { AppRelease } from '@prisma/client';
import { z } from 'zod';
import { badRequest, notFound } from '../common/errors.ts';
import { ENV, type Env } from '../config/env.ts';
import { AuditService } from '../core/audit.service.ts';
import { PrismaService } from '../core/prisma.service.ts';

export const publishReleaseSchema = z.object({
  versionCode: z.number().int().positive(),
  versionName: z.string().trim().min(1).max(40),
  /** Path under /downloads/ on this server, or an absolute URL on PUBLIC_BASE_URL's origin. */
  url: z.string().trim().min(1).max(500),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i, 'sha256 must be 64 hex chars').transform((s) => s.toLowerCase()),
  sizeBytes: z.number().int().positive().optional(),
  minSupportedVersionCode: z.number().int().positive().default(1),
  changelog: z.string().max(4000).optional(),
});
export type PublishRelease = z.infer<typeof publishReleaseSchema>;

/** Self-hosted APK distribution (no Play Store: SMS permissions). Devices verify sha256 + signature. */
@Injectable()
export class ReleasesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Only same-origin download locations are accepted, so a leaked token cannot point devices elsewhere. */
  normalizeUrl(raw: string): string {
    const base = new URL(this.env.PUBLIC_BASE_URL);
    let u: URL;
    try {
      u = new URL(raw, base);
    } catch {
      throw badRequest('url is not a valid URL');
    }
    if (u.origin !== base.origin || !u.pathname.startsWith('/downloads/') || u.pathname.includes('..')) {
      throw badRequest('url must be under /downloads/ on this server');
    }
    return u.pathname;
  }

  view(r: AppRelease) {
    return {
      versionCode: r.versionCode,
      versionName: r.versionName,
      url: new URL(r.url, this.env.PUBLIC_BASE_URL).toString(),
      sha256: r.sha256,
      sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes),
      minSupportedVersionCode: r.minSupportedVersionCode,
      changelog: r.changelog,
      publishedAt: r.publishedAt.toISOString(),
    };
  }

  async latest() {
    const r = await this.prisma.appRelease.findFirst({ where: { platform: 'ANDROID' }, orderBy: { versionCode: 'desc' } });
    if (!r) throw notFound('Release');
    return this.view(r);
  }

  async list() {
    const rows = await this.prisma.appRelease.findMany({ where: { platform: 'ANDROID' }, orderBy: { versionCode: 'desc' }, take: 50 });
    return rows.map((r) => this.view(r));
  }

  async publish(input: PublishRelease, actor: string | null) {
    const url = this.normalizeUrl(input.url);
    const data = {
      versionName: input.versionName,
      url,
      sha256: input.sha256,
      sizeBytes: input.sizeBytes === undefined ? null : BigInt(input.sizeBytes),
      minSupportedVersionCode: input.minSupportedVersionCode,
      changelog: input.changelog ?? null,
    };
    const row = await this.prisma.appRelease.upsert({
      where: { platform_versionCode: { platform: 'ANDROID', versionCode: input.versionCode } },
      create: { platform: 'ANDROID', versionCode: input.versionCode, ...data },
      update: data,
    });
    await this.audit.log({ actorId: actor, action: 'app.release.publish', entity: 'AppRelease', entityId: row.id, data: { versionCode: input.versionCode, versionName: input.versionName } });
    return this.view(row);
  }
}
