import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ROLE: z.enum(['api', 'worker', 'all']).default('all'),
  PORT: z.coerce.number().int().default(3000),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:8080'),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:8080'),
  TRUST_PROXY: bool.default(true),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 chars'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().int().default(30),
  /** Field-level encryption key for secrets stored in SystemConfig (base64, 32 bytes). */
  DATA_ENCRYPTION_KEY: z.string().optional(),

  /** Ed25519 private key (PKCS#8 PEM or base64 DER) used to sign rule bundles. */
  RULES_SIGNING_KEY: z.string().optional(),
  RULES_BUNDLE_PATH: z.string().default('../rules/bundle/bundle.json'),
  RULES_FIXTURES_DIR: z.string().default('../rules/fixtures'),

  ADMIN_BOOTSTRAP_PHONE: z.string().optional(),
  REGISTRATION_OPEN: bool.default(true),

  FIREBASE_SERVICE_ACCOUNT_FILE: z.string().optional(),

  // Defaults for SystemConfig (admin UI can override at runtime)
  SMS_PROVIDER: z.enum(['AFROMESSAGE', 'GEEZSMS', 'LOG', 'NONE']).default('LOG'),
  AFROMESSAGE_TOKEN: z.string().optional(),
  AFROMESSAGE_SENDER: z.string().optional(),
  AFROMESSAGE_IDENTIFIER: z.string().optional(),
  GEEZSMS_TOKEN: z.string().optional(),
  GEEZSMS_SHORTCODE_ID: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_SECURE: bool.default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().default('Gebi <no-reply@gebi.local>'),

  VERIFICATION_HTTP_PROXY: z.string().optional(),
  VERIFICATION_TIMEOUT_MS: z.coerce.number().int().default(20000),

  METRICS_ENABLED: bool.default(true),
  /** Worker-only: port of the internal /metrics + /health endpoint. */
  METRICS_PORT: z.coerce.number().int().default(9464),
  /** Lets CI publish APK release metadata without a user session (header X-Release-Token). */
  RELEASE_PUBLISH_TOKEN: z.string().min(32).optional(),
}).superRefine((e, ctx) => {
  if (e.NODE_ENV === 'production' && !e.DATA_ENCRYPTION_KEY) {
    ctx.addIssue({ code: 'custom', path: ['DATA_ENCRYPTION_KEY'], message: 'required in production (openssl rand -base64 32)' });
  }
  if (e.DATA_ENCRYPTION_KEY && Buffer.from(e.DATA_ENCRYPTION_KEY, 'base64').length !== 32) {
    ctx.addIssue({ code: 'custom', path: ['DATA_ENCRYPTION_KEY'], message: 'must be 32 bytes, base64 encoded' });
  }
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached && source === process.env) return cached;
  // `KEY=` in an .env file means "not set": drop empty values so defaults and optional checks apply.
  const present = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = envSchema.safeParse(present);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (source === process.env) cached = parsed.data;
  return parsed.data;
}

export const ENV = Symbol('ENV');
