import { DynamicModule, Inject, Injectable, Module, OnApplicationBootstrap, type Provider } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { LoggerModule } from 'nestjs-pino';
import { AdminController } from '../admin/admin.controller.ts';
import { AuthController } from '../auth/auth.controller.ts';
import { JwtAuthGuard } from '../common/auth.ts';
import { AllExceptionsFilter } from '../common/http-exception.filter.ts';
import { ENV, type Env } from '../config/env.ts';
import { DevicesController } from '../devices/devices.controller.ts';
import { ExpectedPaymentsController } from '../expected/expected-payments.controller.ts';
import { MaintenanceService } from '../jobs/maintenance.service.ts';
import { DeliveryProcessor, MaintenanceProcessor, VerificationProcessor } from '../jobs/processors.ts';
import { HealthController } from '../ops/health.controller.ts';
import { RealtimeGateway } from '../realtime/realtime.gateway.ts';
import { RulesController } from '../rules/rules.controller.ts';
import { ShopsController } from '../shops/shops.controller.ts';
import { TransactionsController } from '../transactions/transactions.controller.ts';
import { VerificationController } from '../verification/verification.controller.ts';
import { DomainModule, EnvModule } from './domain.module.ts';

export type AppRole = Env['APP_ROLE'];

/** Rate limits per authenticated user (falls back to client IP for anonymous routes). */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const user = req.user as { id?: string } | undefined;
    return user?.id ? `u:${user.id}` : `ip:${String(req.ip ?? 'unknown')}`;
  }
}

/** Registers the maintenance schedulers once the worker is up. */
@Injectable()
class WorkerBootstrap implements OnApplicationBootstrap {
  constructor(@Inject(MaintenanceService) private readonly maintenance: MaintenanceService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.maintenance.schedule();
  }
}

const QUIET_ROUTES = new Set(['/health/live', '/health/ready', '/metrics']);

const loggerModule = LoggerModule.forRootAsync({
  imports: [EnvModule],
  inject: [ENV],
  useFactory: (env: Env) => ({
    pinoHttp: {
      level: env.LOG_LEVEL,
      genReqId: (req: IncomingMessage) => {
        const incoming = req.headers['x-request-id'];
        return typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
      },
      autoLogging: { ignore: (req: IncomingMessage) => QUIET_ROUTES.has((req.url ?? '').split('?')[0]) },
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-release-token"]', 'req.headers["idempotency-key"]'],
        censor: '[redacted]',
      },
      serializers: { req: (req: { id: string; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url.split('?')[0] }) },
      ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty', options: { singleLine: true } } } : {}),
    },
  }),
});

@Module({})
export class RootModule {
  static register(role: AppRole): DynamicModule {
    const api = role !== 'worker';
    const worker = role !== 'api';
    const providers: Provider[] = [];
    if (api) {
      providers.push(
        RealtimeGateway,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: UserThrottlerGuard },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      );
    }
    if (worker) providers.push(MaintenanceService, DeliveryProcessor, VerificationProcessor, MaintenanceProcessor, WorkerBootstrap);
    return {
      module: RootModule,
      imports: [
        EnvModule,
        loggerModule,
        DomainModule,
        ...(api ? [ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }] })] : []),
      ],
      controllers: api
        ? [
            AuthController,
            ShopsController,
            DevicesController,
            TransactionsController,
            VerificationController,
            ExpectedPaymentsController,
            RulesController,
            AdminController,
            HealthController,
          ]
        : [],
      providers,
    };
  }
}
