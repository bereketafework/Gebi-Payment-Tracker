import { Body, Controller, Get, HttpCode, Inject, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AdminOnly, AuthUser, CurrentUser, Public } from '../common/auth.ts';
import { sha256Hex } from '../common/util.ts';
import { zBody } from '../common/zod.pipe.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { RealtimePublisher } from '../realtime/realtime.publisher.ts';
import type { RuleBundle } from '../parser/rule-types.ts';
import { RulesService } from './rules.service.ts';

const unknownSchema = z.object({
  sender: z.string().min(1).max(40),
  skeleton: z.string().min(10).max(1000),
  skeletonHash: z.string().min(8).max(128).optional(),
  providerGuess: z.string().max(40).optional(),
});

const publishSchema = z.object({ bundle: z.record(z.string(), z.unknown()), notes: z.string().max(500).optional() });

@Controller()
export class RulesController {
  constructor(
    @Inject(RulesService) private readonly rules: RulesService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RealtimePublisher) private readonly rt: RealtimePublisher,
  ) {}

  @Public()
  @Get('rules/bundle')
  async bundle(@Query('currentVersion') current: string | undefined, @Res({ passthrough: true }) res: Response) {
    const v = current !== undefined && /^\d+$/.test(current) ? Number(current) : undefined;
    const b = await this.rules.bundleFor(v);
    if (!b) {
      res.status(204);
      return undefined;
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    return b;
  }

  @Public()
  @Get('rules/public-key')
  publicKey() {
    return this.rules.publicKey();
  }

  /** Consented report of an SMS format the device could not parse (digits/names masked on device). */
  @Post('rules/unknown')
  @HttpCode(202)
  async unknown(@CurrentUser() _u: AuthUser, @Body(zBody(unknownSchema)) body: z.infer<typeof unknownSchema>) {
    // Defence in depth: re-mask any digit runs the client may have left in.
    const skeleton = body.skeleton.replace(/\d+/g, '#');
    const hash = sha256Hex(`${body.sender.toUpperCase()}|${skeleton}`);
    await this.prisma.unknownTemplate.upsert({
      where: { skeletonHash: hash },
      create: { skeletonHash: hash, skeleton, sender: body.sender, providerGuess: body.providerGuess },
      update: { count: { increment: 1 }, lastSeenAt: new Date() },
    });
    return { accepted: true };
  }

  @AdminOnly()
  @Get('admin/rules/unknown')
  listUnknown() {
    return this.prisma.unknownTemplate.findMany({ orderBy: [{ count: 'desc' }, { lastSeenAt: 'desc' }], take: 200 });
  }

  @AdminOnly()
  @Get('admin/rules/bundles')
  listBundles() {
    return this.prisma.ruleBundleVersion.findMany({
      orderBy: { version: 'desc' },
      take: 50,
      select: { version: true, notes: true, createdAt: true, createdById: true, minAppVersion: true, keyId: true },
    });
  }

  @AdminOnly()
  @Get('admin/rules/current')
  async current() {
    const b = await this.rules.bundleFor(undefined);
    return b ? { version: b.version, bundle: JSON.parse(b.bundle) } : null;
  }

  @AdminOnly()
  @Post('admin/rules/bundles')
  async publish(@CurrentUser() u: AuthUser, @Body(zBody(publishSchema)) body: z.infer<typeof publishSchema>) {
    const res = await this.rules.publish(body.bundle as unknown as RuleBundle, u.id, body.notes);
    await this.rt.broadcast('rules.updated', { version: res.version });
    return res;
  }
}
