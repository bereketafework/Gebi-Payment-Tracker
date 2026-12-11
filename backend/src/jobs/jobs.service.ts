import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { JobsOptions, Queue } from 'bullmq';

export const Q_DELIVERY = 'delivery';
export const Q_VERIFICATION = 'verification';
export const Q_MAINTENANCE = 'maintenance';

export type DeliveryJob =
  | { kind: 'fanout'; transactionId: string }
  | { kind: 'escalate'; transactionId: string; userId: string; stage: 'SMS' | 'EMAIL' }
  | { kind: 'device-sms-timeout'; smsJobId: string };

export interface VerificationJob {
  transactionId: string;
  thenFanout?: boolean;
}

const DEFAULTS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 3_600, count: 5_000 },
  removeOnFail: { age: 7 * 86_400 },
};

/**
 * Job producer. Job ids are deterministic so re-enqueueing (sweepers, retries, duplicate ingests)
 * never creates duplicate work — together with DB state re-checks this gives effectively-once effects.
 */
@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);

  constructor(
    @InjectQueue(Q_DELIVERY) private readonly delivery: Queue<DeliveryJob>,
    @InjectQueue(Q_VERIFICATION) private readonly verification: Queue<VerificationJob>,
  ) {}

  async fanout(transactionId: string): Promise<void> {
    await this.add(this.delivery, 'fanout', { kind: 'fanout', transactionId }, { jobId: `fanout_${transactionId}` });
  }

  async escalate(transactionId: string, userId: string, stage: 'SMS' | 'EMAIL', delayMs: number): Promise<void> {
    await this.add(
      this.delivery,
      'escalate',
      { kind: 'escalate', transactionId, userId, stage },
      { jobId: `esc_${stage}_${transactionId}_${userId}`, delay: Math.max(0, delayMs) },
    );
  }

  async deviceSmsTimeout(smsJobId: string, delayMs: number): Promise<void> {
    await this.add(this.delivery, 'device-sms-timeout', { kind: 'device-sms-timeout', smsJobId }, { jobId: `devsms_${smsJobId}`, delay: delayMs });
  }

  async verify(transactionId: string, thenFanout = false): Promise<void> {
    await this.add(this.verification, 'verify', { transactionId, thenFanout }, { jobId: `verify_${transactionId}_${Date.now()}`, attempts: 3, backoff: { type: 'exponential', delay: 15_000 } });
  }

  /** Enqueue failures are logged, not thrown: the maintenance sweeper re-enqueues from DB state. */
  private async add<T>(queue: Queue<T>, name: string, data: T, opts: JobsOptions): Promise<void> {
    try {
      await (queue as Queue).add(name, data, { ...DEFAULTS, ...opts });
    } catch (e) {
      this.logger.error(`Failed to enqueue ${name} (${opts.jobId}): ${(e as Error).message}`);
    }
  }
}
