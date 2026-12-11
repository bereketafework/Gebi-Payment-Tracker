import { Counter, collectDefaultMetrics, Histogram, Registry } from 'prom-client';

/** One registry per process (api / worker). Labels are low-cardinality by design: no ids, no shops. */
export const registry = new Registry();
let defaultsOn = false;

export function enableDefaultMetrics(role: string): void {
  if (defaultsOn) return;
  registry.setDefaultLabels({ role });
  collectDefaultMetrics({ register: registry });
  defaultsOn = true;
}

export const httpDuration = new Histogram({
  name: 'gebi_http_request_duration_seconds',
  help: 'HTTP request duration',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const ingestTotal = new Counter({
  name: 'gebi_ingest_total',
  help: 'Transactions ingested from capture phones',
  labelNames: ['provider', 'direction', 'duplicate'] as const,
  registers: [registry],
});

export const verificationTotal = new Counter({
  name: 'gebi_verification_total',
  help: 'Bank receipt verifications by outcome',
  labelNames: ['provider', 'status', 'cached'] as const,
  registers: [registry],
});

export const verificationDuration = new Histogram({
  name: 'gebi_verification_duration_seconds',
  help: 'Time to fetch and check a bank receipt',
  labelNames: ['provider'] as const,
  buckets: [0.25, 0.5, 1, 2, 5, 10, 20, 40],
  registers: [registry],
});

export const deliveryTotal = new Counter({
  name: 'gebi_delivery_total',
  help: 'Notification deliveries by channel and outcome',
  labelNames: ['channel', 'status'] as const,
  registers: [registry],
});
