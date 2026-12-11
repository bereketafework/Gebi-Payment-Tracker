import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ReleasesService } from '../admin/releases.service.ts';
import { AuthService } from '../auth/auth.service.ts';
import { ENV, loadEnv, type Env } from '../config/env.ts';
import { AuditService } from '../core/audit.service.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { redisConnectionOptions, RedisService } from '../core/redis.ts';
import { SystemConfigService } from '../core/system-config.service.ts';
import { DeliveryService } from '../delivery/delivery.service.ts';
import { EmailService } from '../delivery/email.service.ts';
import { PushService } from '../delivery/push.service.ts';
import { SmsGatewayService } from '../delivery/sms/sms-gateway.service.ts';
import { DevicesService } from '../devices/devices.service.ts';
import { ExpectedPaymentsService } from '../expected/expected-payments.service.ts';
import { JobsService, Q_DELIVERY, Q_MAINTENANCE, Q_VERIFICATION } from '../jobs/jobs.service.ts';
import { PresenceService } from '../realtime/presence.service.ts';
import { RealtimePublisher } from '../realtime/realtime.publisher.ts';
import { RulesService } from '../rules/rules.service.ts';
import { ShopAccessService } from '../shops/shop-access.service.ts';
import { ShopsService } from '../shops/shops.service.ts';
import { TransactionsService } from '../transactions/transactions.service.ts';
import { VerificationService } from '../verification/verification.service.ts';

/** Validated environment, available everywhere as `@Inject(ENV)`. */
@Global()
@Module({ providers: [{ provide: ENV, useFactory: () => loadEnv() }], exports: [ENV] })
export class EnvModule {}

const SERVICES = [
  PrismaService,
  RedisService,
  SystemConfigService,
  AuditService,
  RealtimePublisher,
  PresenceService,
  RulesService,
  ShopAccessService,
  AuthService,
  ShopsService,
  DevicesService,
  TransactionsService,
  DeliveryService,
  PushService,
  EmailService,
  SmsGatewayService,
  VerificationService,
  ExpectedPaymentsService,
  JobsService,
  ReleasesService,
];

/**
 * Every domain service, shared by the API and the worker roles. The services form one tightly
 * connected graph (ingest → verify → fan-out → escalate), so they live in one module.
 */
@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      imports: [EnvModule],
      inject: [ENV],
      useFactory: (env: Env) => ({
        secret: env.JWT_ACCESS_SECRET,
        signOptions: { algorithm: 'HS256', expiresIn: env.JWT_ACCESS_TTL_SECONDS },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
    BullModule.forRootAsync({
      imports: [EnvModule],
      inject: [ENV],
      useFactory: (env: Env) => ({ connection: redisConnectionOptions(env.REDIS_URL), prefix: 'gebi' }),
    }),
    BullModule.registerQueue({ name: Q_DELIVERY }, { name: Q_VERIFICATION }, { name: Q_MAINTENANCE }),
  ],
  providers: SERVICES,
  exports: [...SERVICES, BullModule],
})
export class DomainModule {}
