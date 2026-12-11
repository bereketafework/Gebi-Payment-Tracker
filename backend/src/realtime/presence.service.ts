import { Inject, Injectable } from '@nestjs/common';
import { RedisService } from '../core/redis.ts';

const KEY = (userId: string) => `presence:${userId}`;
const DKEY = (deviceId: string) => `presence:device:${deviceId}`;
const TTL_SECONDS = 120;

/**
 * Online presence = at least one live socket for the user. Stored as a Redis set of socket ids
 * with a TTL refreshed on every client ping, so crashed API replicas cannot leave ghosts behind.
 */
@Injectable()
export class PresenceService {
  constructor(@Inject(RedisService) private readonly redis: RedisService) {}

  async connected(userId: string, socketId: string): Promise<void> {
    await this.redis.client.multi().sadd(KEY(userId), socketId).expire(KEY(userId), TTL_SECONDS).exec();
  }

  async refresh(userId: string): Promise<void> {
    await this.redis.client.expire(KEY(userId), TTL_SECONDS);
  }

  async disconnected(userId: string, socketId: string): Promise<void> {
    await this.redis.client.srem(KEY(userId), socketId);
  }

  async deviceConnected(deviceId: string, socketId: string): Promise<void> {
    await this.redis.client.multi().sadd(DKEY(deviceId), socketId).expire(DKEY(deviceId), TTL_SECONDS).exec();
  }

  async deviceRefresh(deviceId: string): Promise<void> {
    await this.redis.client.expire(DKEY(deviceId), TTL_SECONDS);
  }

  async deviceDisconnected(deviceId: string, socketId: string): Promise<void> {
    await this.redis.client.srem(DKEY(deviceId), socketId);
  }

  async isDeviceOnline(deviceId: string): Promise<boolean> {
    return (await this.redis.client.scard(DKEY(deviceId))) > 0;
  }

  async isOnline(userId: string): Promise<boolean> {
    return (await this.redis.client.scard(KEY(userId))) > 0;
  }

  async onlineMap(userIds: string[]): Promise<Map<string, boolean>> {
    if (userIds.length === 0) return new Map();
    const pipe = this.redis.client.pipeline();
    for (const id of userIds) pipe.scard(KEY(id));
    const res = (await pipe.exec()) ?? [];
    return new Map(userIds.map((id, i) => [id, Number(res[i]?.[1] ?? 0) > 0]));
  }
}
