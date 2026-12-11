import { Controller, Get, Header, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../common/auth.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { RedisService } from '../core/redis.ts';
import { registry } from './metrics.ts';

/** Liveness / readiness for Docker & Caddy, Prometheus scrape. Not exposed publicly (see Caddyfile). */
@Controller()
export class HealthController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
  ) {}

  @Public()
  @Get('health/live')
  live() {
    return { status: 'ok' };
  }

  @Public()
  @Get('health/ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const checks = await Promise.all([
      this.prisma.$queryRaw`SELECT 1`.then(() => true, () => false),
      this.redis.client.ping().then((p) => p === 'PONG', () => false),
    ]);
    const [database, redis] = checks;
    const ok = checks.every(Boolean);
    if (!ok) res.status(503);
    return { status: ok ? 'ok' : 'degraded', database, redis };
  }

  @Public()
  @Get('metrics')
  @Header('Cache-Control', 'no-store')
  async metrics(@Res() res: Response) {
    res.setHeader('Content-Type', registry.contentType);
    res.send(await registry.metrics());
  }
}
