import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env.ts';

/** Shared ioredis connection for caching, presence, rate counters and the socket emitter. */
@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;
  private readonly logger = new Logger(RedisService.name);

  constructor(@Inject(ENV) env: Env) {
    this.client = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true, lazyConnect: false });
    attachErrorLogger(this.client, this.logger);
  }

  /** Separate connection (e.g. for pub/sub subscribers, which block the connection). */
  duplicate(): Redis {
    return attachErrorLogger(this.client.duplicate(), this.logger);
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit().catch(() => undefined);
  }
}

export function redisConnectionOptions(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname && u.pathname !== '/' ? Number(u.pathname.slice(1)) : 0,
    tls: u.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

/** ioredis reconnects on its own; log outages once per 30 s instead of crashing on 'error' events. */
export function attachErrorLogger(client: Redis, logger: Pick<Logger, 'warn'>): Redis {
  let last = 0;
  client.on('error', (e: Error) => {
    if (Date.now() - last < 30_000) return;
    last = Date.now();
    logger.warn(`Redis: ${e.message}`);
  });
  return client;
}
