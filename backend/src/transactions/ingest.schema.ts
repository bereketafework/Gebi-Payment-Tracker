import { z } from 'zod';
import { zMoney } from '../common/util.ts';

const optMoney = zMoney.nullable().optional();

export const ingestSchema = z.object({
  clientId: z.string().min(8).max(100),
  deviceId: z.string().uuid(),
  provider: z.string().min(1).max(40),
  direction: z.enum(['CREDIT', 'DEBIT']),
  type: z.string().max(20).default('TRANSFER'),
  amount: zMoney,
  currency: z.string().max(5).default('ETB'),
  counterparty: z.string().max(160).nullable().optional(),
  counterpartyAccount: z.string().max(60).nullable().optional(),
  reference: z.string().max(80).nullable().optional(),
  receiptUrl: z.string().max(400).nullable().optional(),
  reason: z.string().max(300).nullable().optional(),
  balance: optMoney,
  fee: optMoney,
  accountSuffix: z.string().max(20).nullable().optional(),
  occurredAt: z.coerce.date(),
  receivedAt: z.coerce.date(),
  sender: z.string().min(1).max(40),
  simSlot: z.number().int().min(0).max(8).nullable().optional(),
  rawBody: z.string().max(2000).nullable().optional(),
  parse: z
    .object({
      source: z.enum(['PATTERN', 'FALLBACK', 'MANUAL', 'SERVER']),
      ruleVersion: z.number().int().nullable().optional(),
      patternId: z.string().max(80).nullable().optional(),
      confidence: z.number().min(0).max(1).nullable().optional(),
    })
    .default({ source: 'PATTERN' }),
  deviceFlags: z.array(z.enum(['SPOOF_SUSPECT', 'UNKNOWN_FORMAT', 'LATE_CAPTURE'])).max(5).default([]),
  deviceDeliveries: z
    .array(
      z.object({
        userId: z.string().uuid(),
        channel: z.literal('SMS'),
        status: z.enum(['SENT', 'FAILED']),
        at: z.coerce.date(),
        error: z.string().max(300).optional(),
      }),
    )
    .max(100)
    .default([]),
});
export type IngestInput = z.infer<typeof ingestSchema>;

export const batchSchema = z.object({ items: z.array(z.unknown()).min(1).max(50) });

export const manualSchema = z.object({
  provider: z.string().min(1).max(40),
  direction: z.enum(['CREDIT', 'DEBIT']),
  amount: zMoney,
  reference: z.string().max(80).nullable().optional(),
  counterparty: z.string().max(160).nullable().optional(),
  reason: z.string().max(300).nullable().optional(),
  occurredAt: z.coerce.date().optional(),
});

export const listQuerySchema = z.object({
  direction: z.enum(['CREDIT', 'DEBIT']).optional(),
  provider: z.string().max(40).optional(),
  status: z.enum(['PENDING', 'VERIFIED', 'MISMATCH', 'NOT_FOUND', 'UNREACHABLE', 'UNSUPPORTED', 'SKIPPED', 'ERROR']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  q: z.string().max(80).optional(),
  minAmount: zMoney.optional(),
  maxAmount: zMoney.optional(),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListQuery = z.infer<typeof listQuerySchema>;
