import { Inject, Injectable, Logger } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import { RedisService } from '../core/redis.ts';

export const RT_NAMESPACE = '/rt';
export const userRoom = (id: string) => `user:${id}`;
export const deviceRoom = (id: string) => `device:${id}`;

/**
 * Emits Socket.IO events through Redis so ANY process (API or worker) can publish to clients
 * connected to any API replica (works with @socket.io/redis-adapter on the API side).
 */
@Injectable()
export class RealtimePublisher {
  private readonly logger = new Logger(RealtimePublisher.name);
  private readonly emitter: Emitter;

  constructor(@Inject(RedisService) redis: RedisService) {
    this.emitter = new Emitter(redis.client).of(RT_NAMESPACE) as unknown as Emitter;
  }

  async toUser(userId: string, event: string, payload: unknown): Promise<void> {
    this.emit(userRoom(userId), event, payload);
  }

  async toDevice(deviceId: string, event: string, payload: unknown): Promise<void> {
    this.emit(deviceRoom(deviceId), event, payload);
  }

  async broadcast(event: string, payload: unknown): Promise<void> {
    try {
      this.emitter.emit(event, payload);
    } catch (e) {
      this.logger.warn(`broadcast ${event} failed: ${(e as Error).message}`);
    }
  }

  private emit(room: string, event: string, payload: unknown): void {
    try {
      this.emitter.to(room).emit(event, payload);
    } catch (e) {
      this.logger.warn(`emit ${event} → ${room} failed: ${(e as Error).message}`);
    }
  }
}
