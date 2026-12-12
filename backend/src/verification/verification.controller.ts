import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../common/auth.ts';
import { badRequest } from '../common/errors.ts';
import { zMoney } from '../common/util.ts';
import { zBody } from '../common/zod.pipe.ts';
import { ShopAccessService } from '../shops/shop-access.service.ts';
import { VerificationService } from './verification.service.ts';

const uuid = new ParseUUIDPipe();
const str = (max: number) => z.string().trim().min(1).max(max).optional();

export const verifyRequestSchema = z
  .object({
    provider: str(40),
    reference: str(80),
    receiptUrl: str(2000),
    qrData: str(2000),
    accountSuffix: str(30),
    phoneNumber: str(20),
    shopId: z.string().uuid().optional(),
    expectedAmount: zMoney.optional(),
    /** A payment from the caller's own SMS (personal use): which way the money went, and when. */
    direction: z.enum(['CREDIT', 'DEBIT']).optional(),
    occurredAt: z.coerce.date().optional(),
  })
  .refine((b) => b.reference || b.receiptUrl || b.qrData, 'reference, receiptUrl or qrData is required');

@Controller()
export class VerificationController {
  constructor(
    @Inject(VerificationService) private readonly verification: VerificationService,
    @Inject(ShopAccessService) private readonly access: ShopAccessService,
  ) {}

  @Get('verification/providers')
  providers() {
    return this.verification.providers();
  }

  /** Verify a receipt a customer shows (link, QR text or reference) against the bank's own record. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('verification/verify')
  @HttpCode(200)
  async verify(@CurrentUser() u: AuthUser, @Body(zBody(verifyRequestSchema)) body: z.infer<typeof verifyRequestSchema>) {
    if (body.shopId) await this.access.requireMember(body.shopId, u.id);
    const { shopId, expectedAmount, direction, occurredAt, ...input } = body;
    if (!input.provider && !input.receiptUrl && !input.qrData) throw badRequest('provider is required when only a reference is given');
    return this.verification.verify(input, {
      requestedById: u.id,
      shopId: shopId ?? null,
      expectedAmount: expectedAmount ?? null,
      // A customer's receipt shown at a shop is money in; the caller states it for their own payments.
      direction: direction ?? (shopId ? 'CREDIT' : null),
      occurredAt: occurredAt ?? null,
    });
  }

  @Get('verification/:id')
  get(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.verification.get(id, u.id);
  }

  @Get('shops/:shopId/verifications')
  history(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.verification.history(shopId, u.id, { cursor, limit: limit ? Number(limit) || undefined : undefined });
  }
}
