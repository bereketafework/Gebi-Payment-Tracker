import { type INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import type { ServerOptions } from 'socket.io';
import { attachErrorLogger } from '../core/redis.ts';

/**
 * Socket.IO adapter backed by Redis pub/sub: rooms span all API replicas, and the worker's
 * RealtimePublisher (redis-emitter) reaches every connected client.
 */
export class RedisIoAdapter extends IoAdapter {
  private adapterFactory?: ReturnType<typeof createAdapter>;
  private clients: Redis[] = [];
  private readonly redisUrl: string;
  private readonly corsOrigins: string[];

  constructor(app: INestApplicationContext, redisUrl: string, corsOrigins: string[]) {
    super(app);
    this.redisUrl = redisUrl;
    this.corsOrigins = corsOrigins;
  }

  async connect(): Promise<void> {
    const logger = new Logger(RedisIoAdapter.name);
    const pub = attachErrorLogger(new Redis(this.redisUrl, { maxRetriesPerRequest: null, lazyConnect: true }), logger);
    const sub = attachErrorLogger(pub.duplicate(), logger);
    await Promise.all([pub.connect(), sub.connect()]);
    this.clients = [pub, sub];
    this.adapterFactory = createAdapter(pub, sub);
  }

  override createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, {
      ...options,
      path: '/socket.io',
      cors: { origin: this.corsOrigins.length ? this.corsOrigins : false, credentials: true },
      maxHttpBufferSize: 256 * 1024,
    } as ServerOptions);
    if (this.adapterFactory) server.adapter(this.adapterFactory);
    return server;
  }

  override async close(server: unknown): Promise<void> {
    await super.close(server as never);
    await Promise.all(this.clients.map((c) => c.quit().catch(() => undefined)));
  }
}
