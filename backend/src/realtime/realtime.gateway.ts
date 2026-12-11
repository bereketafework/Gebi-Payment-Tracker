import { Inject, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { z } from 'zod';
import { AuthUser, verifyAccessToken } from '../common/auth.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { DeliveryService } from '../delivery/delivery.service.ts';
import { TransactionsService } from '../transactions/transactions.service.ts';
import { PresenceService } from './presence.service.ts';
import { deviceRoom, RT_NAMESPACE, userRoom } from './realtime.publisher.ts';

interface SocketData {
  user: AuthUser;
  deviceId?: string;
  timers: NodeJS.Timeout[];
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RtSocket = Socket<any, any, any, SocketData>;

const PRESENCE_REFRESH_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ackItem = z.object({
  deliveryId: z.string().uuid().optional(),
  transactionId: z.string().uuid().optional(),
  state: z.enum(['DELIVERED', 'SEEN']),
  channel: z.enum(['REALTIME', 'PUSH', 'SMS', 'EMAIL']).default('REALTIME'),
});
const ackSchema = z.union([z.object({ acks: z.array(ackItem).min(1).max(200) }), ackItem.transform((a) => ({ acks: [a] }))]);
const syncSchema = z.object({ cursor: z.string().max(500).nullish(), limit: z.number().int().min(1).max(100).optional() }).default({});

function bearer(socket: Socket): string | null {
  const auth = socket.handshake.auth as { token?: unknown } | undefined;
  if (typeof auth?.token === 'string') return auth.token;
  const h = socket.handshake.headers.authorization;
  return typeof h === 'string' && h.startsWith('Bearer ') ? h.slice(7) : null;
}

/**
 * Socket.IO namespace `/rt`. Authentication happens in namespace middleware, so no event is ever
 * handled for an unauthenticated socket. Sockets are disconnected when their access token expires
 * (clients refresh and reconnect), which bounds how long a revoked session can keep listening.
 */
@WebSocketGateway({ namespace: RT_NAMESPACE, transports: ['websocket', 'polling'], pingInterval: 25_000, pingTimeout: 20_000 })
export class RealtimeGateway implements OnGatewayInit, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PresenceService) private readonly presence: PresenceService,
    @Inject(DeliveryService) private readonly delivery: DeliveryService,
    @Inject(TransactionsService) private readonly txs: TransactionsService,
  ) {}

  afterInit(ns: Namespace): void {
    ns.use((socket, next) => {
      this.authenticate(socket as RtSocket)
        .then(() => next())
        .catch((e: Error) => {
          const err = new Error('UNAUTHENTICATED') as Error & { data?: unknown };
          err.data = { code: 'UNAUTHENTICATED', message: e.message };
          next(err);
        });
    });
    ns.on('connection', (socket: RtSocket) => {
      this.onConnected(socket).catch((e) => this.logger.warn(`connect bookkeeping failed: ${(e as Error).message}`));
    });
  }

  private async authenticate(socket: RtSocket): Promise<void> {
    const token = bearer(socket);
    const user = token ? await verifyAccessToken(this.jwt, token) : null;
    if (!user) throw new Error('Invalid or expired access token');
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { disabledAt: true } });
    if (!row || row.disabledAt) throw new Error('Account disabled');
    const exp = (this.jwt.decode(token!) as { exp?: number } | null)?.exp;
    socket.data = { user, timers: [] };
    if (exp) socket.data.timers.push(setTimeout(() => this.expire(socket), Math.max(1_000, exp * 1000 - Date.now())));

    const deviceId = (socket.handshake.auth as { deviceId?: unknown } | undefined)?.deviceId;
    if (typeof deviceId === 'string' && UUID.test(deviceId)) {
      const device = await this.prisma.device.findFirst({ where: { id: deviceId, userId: user.id }, select: { id: true } });
      if (device) socket.data.deviceId = device.id;
    }
  }

  private async onConnected(socket: RtSocket): Promise<void> {
    const { user, deviceId } = socket.data;
    await socket.join(userRoom(user.id));
    await this.presence.connected(user.id, socket.id);
    if (deviceId) {
      await socket.join(deviceRoom(deviceId));
      await this.presence.deviceConnected(deviceId, socket.id);
      await this.prisma.device.update({ where: { id: deviceId }, data: { lastSeenAt: new Date() } });
    }
    socket.data.timers.push(
      setInterval(() => {
        void this.presence.refresh(user.id);
        if (deviceId) void this.presence.deviceRefresh(deviceId);
      }, PRESENCE_REFRESH_MS),
    );
  }

  private expire(socket: RtSocket) {
    socket.emit('error', { code: 'UNAUTHENTICATED', message: 'Access token expired' });
    socket.disconnect(true);
  }

  async handleDisconnect(socket: RtSocket): Promise<void> {
    const data = socket.data as SocketData | undefined;
    if (!data?.user) return;
    for (const t of data.timers) clearTimeout(t);
    await this.presence.disconnected(data.user.id, socket.id).catch(() => undefined);
    if (data.deviceId) await this.presence.deviceDisconnected(data.deviceId, socket.id).catch(() => undefined);
  }

  @SubscribeMessage('ack')
  async onAck(@ConnectedSocket() socket: RtSocket, @MessageBody() body: unknown) {
    const parsed = ackSchema.safeParse(body);
    if (!parsed.success) return { ok: false, error: 'Invalid ack payload' };
    await this.delivery.ack(socket.data.user.id, parsed.data.acks);
    return { ok: true };
  }

  /** Catch-up after reconnect: the caller's cross-shop feed, newest first, paged by cursor. */
  @SubscribeMessage('sync')
  async onSync(@ConnectedSocket() socket: RtSocket, @MessageBody() body: unknown) {
    const parsed = syncSchema.safeParse(body ?? {});
    if (!parsed.success) return { items: [], nextCursor: null, error: 'Invalid sync payload' };
    return this.txs.feed(socket.data.user.id, parsed.data.cursor ?? undefined, parsed.data.limit ?? 50);
  }

  @SubscribeMessage('ping')
  async onPing(@ConnectedSocket() socket: RtSocket) {
    await this.presence.refresh(socket.data.user.id);
    if (socket.data.deviceId) await this.presence.deviceRefresh(socket.data.deviceId);
    return { serverTime: new Date().toISOString() };
  }
}
