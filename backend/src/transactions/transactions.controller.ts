import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../common/auth.ts';
import { badRequest } from '../common/errors.ts';
import { zBody, ZodPipe } from '../common/zod.pipe.ts';
import { DeliveryService } from '../delivery/delivery.service.ts';
import { batchSchema, IngestInput, ingestSchema, listQuerySchema, ListQuery, manualSchema } from './ingest.schema.ts';
import { TransactionsService } from './transactions.service.ts';

const uuid = new ParseUUIDPipe();
const ackSchema = z.object({
  acks: z
    .array(
      z
        .object({
          deliveryId: z.string().uuid().optional(),
          transactionId: z.string().uuid().optional(),
          state: z.enum(['DELIVERED', 'SEEN']),
          channel: z.enum(['REALTIME', 'PUSH', 'SMS', 'EMAIL']).default('PUSH'),
        })
        .refine((a) => a.deliveryId || a.transactionId, 'deliveryId or transactionId required'),
    )
    .min(1)
    .max(200),
});

@Controller()
export class TransactionsController {
  constructor(
    @Inject(TransactionsService) private readonly txs: TransactionsService,
    @Inject(DeliveryService) private readonly delivery: DeliveryService,
  ) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Post('shops/:shopId/transactions/ingest')
  ingest(
    @CurrentUser() u: AuthUser,
    @Param('shopId', uuid) shopId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body(zBody(ingestSchema)) body: IngestInput,
  ) {
    if (key && key !== body.clientId) throw badRequest('Idempotency-Key must equal clientId');
    return this.txs.ingest(shopId, u.id, body);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('shops/:shopId/transactions/ingest/batch')
  @HttpCode(200)
  ingestBatch(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Body(zBody(batchSchema)) body: z.infer<typeof batchSchema>) {
    return this.txs.ingestBatch(shopId, u.id, body.items);
  }

  @Post('shops/:shopId/transactions/manual')
  manual(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Body(zBody(manualSchema)) body: z.infer<typeof manualSchema>) {
    return this.txs.manual(shopId, u.id, body);
  }

  @Get('shops/:shopId/transactions')
  list(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Query(new ZodPipe(listQuerySchema)) q: ListQuery) {
    return this.txs.list(shopId, u.id, q);
  }

  @Get('shops/:shopId/transactions/:id')
  get(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Param('id', uuid) id: string) {
    return this.txs.get(shopId, id, u.id);
  }

  @Post('shops/:shopId/transactions/:id/verify')
  @HttpCode(200)
  reverify(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Param('id', uuid) id: string) {
    return this.txs.reverify(shopId, id, u.id);
  }

  @Get('shops/:shopId/stats')
  stats(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Query('from') from?: string, @Query('to') to?: string) {
    const end = to ? new Date(to) : new Date();
    const start = from ? new Date(from) : new Date(end.getTime() - 30 * 86_400_000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw badRequest('from/to must be ISO dates');
    return this.txs.stats(shopId, u.id, start, end);
  }

  @Get('feed')
  feed(@CurrentUser() u: AuthUser, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    const n = Math.min(Math.max(Number(limit) || 50, 1), 100);
    return this.txs.feed(u.id, cursor, n);
  }

  @Post('deliveries/ack')
  @HttpCode(204)
  async ack(@CurrentUser() u: AuthUser, @Body(zBody(ackSchema)) body: z.infer<typeof ackSchema>) {
    await this.delivery.ack(u.id, body.acks);
  }
}
