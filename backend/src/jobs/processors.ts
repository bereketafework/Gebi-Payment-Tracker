import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { DeliveryService } from '../delivery/delivery.service.ts';
import { SmsGatewayService } from '../delivery/sms/sms-gateway.service.ts';
import { VerificationService } from '../verification/verification.service.ts';
import { DeliveryJob, Q_DELIVERY, Q_MAINTENANCE, Q_VERIFICATION, VerificationJob } from './jobs.service.ts';
import { MaintenanceService } from './maintenance.service.ts';

/** Realtime/push fan-out and the SMS → email escalation ladder. */
@Processor(Q_DELIVERY, { concurrency: 16 })
export class DeliveryProcessor extends WorkerHost {
  constructor(
    @Inject(DeliveryService) private readonly delivery: DeliveryService,
    @Inject(SmsGatewayService) private readonly sms: SmsGatewayService,
  ) {
    super();
  }

  async process(job: Job<DeliveryJob>): Promise<void> {
    const d = job.data;
    switch (d.kind) {
      case 'fanout':
        return this.delivery.fanout(d.transactionId);
      case 'escalate':
        return this.delivery.escalate(d.transactionId, d.userId, d.stage);
      case 'device-sms-timeout':
        return this.sms.deviceTimeout(d.smsJobId);
    }
  }
}

export class RetryableError extends Error {}

/** Bank receipt checks. UNREACHABLE is retried with backoff; the last attempt records it for good. */
@Processor(Q_VERIFICATION, { concurrency: 6 })
export class VerificationProcessor extends WorkerHost {
  constructor(@Inject(VerificationService) private readonly verification: VerificationService) {
    super();
  }

  async process(job: Job<VerificationJob>): Promise<string | null> {
    const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const status = await this.verification.verifyTransaction(job.data.transactionId, { thenFanout: job.data.thenFanout, final });
    if (status === 'UNREACHABLE' && !final) throw new RetryableError('Provider unreachable, retrying');
    return status;
  }
}

/** Repeatable housekeeping jobs (registered by MaintenanceService on worker start). */
@Processor(Q_MAINTENANCE, { concurrency: 1 })
export class MaintenanceProcessor extends WorkerHost {
  private readonly logger = new Logger(MaintenanceProcessor.name);

  constructor(@Inject(MaintenanceService) private readonly maintenance: MaintenanceService) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    const started = Date.now();
    const result = await this.maintenance.run(job.name);
    const ms = Date.now() - started;
    if (ms > 5_000) this.logger.warn(`maintenance ${job.name} took ${ms} ms`);
    return result;
  }
}
