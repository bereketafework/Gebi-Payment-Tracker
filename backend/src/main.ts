import 'reflect-metadata';
import { Logger as NestLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { Logger } from 'nestjs-pino';
import { RootModule } from './app/root.module.ts';
import { loadEnv, type Env } from './config/env.ts';
import { enableDefaultMetrics, httpDuration, registry } from './ops/metrics.ts';
import { RedisIoAdapter } from './realtime/redis-io.adapter.ts';

const UNPREFIXED = ['health/live', 'health/ready', 'metrics'];

async function startApi(env: Env) {
  const app = await NestFactory.create<NestExpressApplication>(RootModule.register(env.APP_ROLE), { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.set('trust proxy', env.TRUST_PROXY ? 1 : false); // exactly one hop: Caddy
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
  const origins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  app.enableCors({ origin: origins.length ? origins : false, credentials: true, maxAge: 600 });
  app.useBodyParser('json', { limit: '512kb' });
  app.setGlobalPrefix('api/v1', { exclude: UNPREFIXED });

  if (env.METRICS_ENABLED) {
    enableDefaultMetrics(env.APP_ROLE);
    app.use((req: Request, res: Response, next: NextFunction) => {
      const end = httpDuration.startTimer();
      res.on('finish', () => {
        const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : 'unmatched';
        end({ method: req.method, route, status: String(res.statusCode) });
      });
      next();
    });
  }

  const io = new RedisIoAdapter(app, env.REDIS_URL, origins);
  await io.connect();
  app.useWebSocketAdapter(io);
  app.enableShutdownHooks();
  await app.listen(env.PORT, '0.0.0.0');
  new NestLogger('Bootstrap').log(`Gebi ${env.APP_ROLE} listening on :${env.PORT}`);
}

async function startWorker(env: Env) {
  const app = await NestFactory.createApplicationContext(RootModule.register('worker'), { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  enableDefaultMetrics('worker');
  // Internal-only endpoint for Docker health checks and Prometheus.
  const server = createServer((req, res) => {
    if (req.url === '/health/live') {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
    } else if (req.url === '/metrics' && env.METRICS_ENABLED) {
      registry.metrics().then((body) => res.writeHead(200, { 'content-type': registry.contentType }).end(body));
    } else {
      res.writeHead(404).end();
    }
  });
  server.listen(env.METRICS_PORT, '0.0.0.0');
  const close = () => server.close();
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
  new NestLogger('Bootstrap').log(`Gebi worker running (metrics on :${env.METRICS_PORT})`);
}

async function main() {
  // Local development convenience; containers get their environment from compose (no file).
  if (existsSync('.env')) process.loadEnvFile('.env');
  const env = loadEnv();
  if (env.APP_ROLE === 'worker') await startWorker(env);
  else await startApi(env);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
