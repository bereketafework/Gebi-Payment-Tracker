import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.ts';
import { decryptSecret, deepMerge, encryptSecret, isMasked, maskSecret } from '../common/util.ts';
import { PrismaService } from './prisma.service.ts';

/**
 * Runtime-editable system configuration (admin UI → PUT /admin/config). Stored in SystemConfig
 * as one JSON document per section. Secrets are encrypted at rest and returned masked.
 */
export const systemConfigSchema = z.object({
  registration: z.object({ open: z.boolean() }),
  sms: z.object({
    provider: z.enum(['AFROMESSAGE', 'GEEZSMS', 'LOG', 'NONE']),
    afromessage: z.object({
      baseUrl: z.string().url(),
      token: z.string().nullable(),
      identifier: z.string().nullable(),
      sender: z.string().nullable(),
      callbackUrl: z.string().nullable(),
    }),
    geezsms: z.object({
      baseUrl: z.string().url(),
      token: z.string().nullable(),
      shortcodeId: z.string().nullable(),
    }),
    defaultMaxPerShopPerDay: z.number().int().min(0),
  }),
  smtp: z.object({
    enabled: z.boolean(),
    host: z.string().nullable(),
    port: z.number().int(),
    secure: z.boolean(),
    user: z.string().nullable(),
    password: z.string().nullable(),
    from: z.string(),
  }),
  push: z.object({
    fcmEnabled: z.boolean(),
    unifiedPushEnabled: z.boolean(),
    /** UnifiedPush endpoints are only POSTed to on these hosts (SSRF protection). */
    unifiedPushAllowedHosts: z.array(z.string().min(1)),
  }),
  verification: z.object({
    enabled: z.boolean(),
    timeoutMs: z.number().int().min(1000).max(120000),
    httpProxy: z.string().nullable(),
    cacheHours: z.number().int().min(0),
    /** Per-provider overrides: enable/disable, origin override (bank moved host), TLS mode. */
    providers: z.record(
      z.string(),
      z.object({
        enabled: z.boolean().optional(),
        origin: z.string().url().optional(),
        tls: z.enum(['strict', 'insecure']).optional(),
      }),
    ),
  }),
  capture: z.object({ silentCheckIntervalMinutes: z.number().int().min(1) }),
});

export type SystemConfig = z.infer<typeof systemConfigSchema>;

const SECRET_PATHS = ['sms.afromessage.token', 'sms.geezsms.token', 'smtp.password', 'verification.httpProxy'];

@Injectable()
export class SystemConfigService {
  private readonly logger = new Logger(SystemConfigService.name);
  private cache: { value: SystemConfig; at: number } | null = null;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  defaults(): SystemConfig {
    const e = this.env;
    return {
      registration: { open: e.REGISTRATION_OPEN },
      sms: {
        provider: e.SMS_PROVIDER,
        afromessage: {
          baseUrl: 'https://api.afromessage.com/api',
          token: e.AFROMESSAGE_TOKEN ?? null,
          identifier: e.AFROMESSAGE_IDENTIFIER ?? null,
          sender: e.AFROMESSAGE_SENDER ?? null,
          callbackUrl: null,
        },
        geezsms: {
          baseUrl: 'https://api.geezsms.com/api/v1',
          token: e.GEEZSMS_TOKEN ?? null,
          shortcodeId: e.GEEZSMS_SHORTCODE_ID ?? null,
        },
        defaultMaxPerShopPerDay: 200,
      },
      smtp: {
        enabled: !!e.SMTP_HOST,
        host: e.SMTP_HOST ?? null,
        port: e.SMTP_PORT,
        secure: e.SMTP_SECURE,
        user: e.SMTP_USER ?? null,
        password: e.SMTP_PASSWORD ?? null,
        from: e.SMTP_FROM,
      },
      push: { fcmEnabled: !!e.FIREBASE_SERVICE_ACCOUNT_FILE, unifiedPushEnabled: true, unifiedPushAllowedHosts: ['ntfy.sh'] },
      verification: {
        enabled: true,
        timeoutMs: e.VERIFICATION_TIMEOUT_MS,
        httpProxy: e.VERIFICATION_HTTP_PROXY ?? null,
        cacheHours: 24,
        providers: {},
      },
      capture: { silentCheckIntervalMinutes: 5 },
    };
  }

  /** Effective config with secrets decrypted (internal use only). Cached for 30 s. */
  async get(): Promise<SystemConfig> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.value;
    const rows = await this.prisma.systemConfig.findMany();
    let merged: SystemConfig = this.defaults();
    for (const row of rows) {
      merged = deepMerge(merged, { [row.key]: row.value });
    }
    for (const path of SECRET_PATHS) {
      const v = getPath(merged, path);
      if (typeof v === 'string') {
        try {
          setPath(merged, path, decryptSecret(v, this.env.DATA_ENCRYPTION_KEY));
        } catch (e) {
          this.logger.error(`Cannot decrypt ${path}: ${(e as Error).message}`);
          setPath(merged, path, null);
        }
      }
    }
    const parsed = systemConfigSchema.safeParse(merged);
    const value = parsed.success ? parsed.data : this.defaults();
    if (!parsed.success) this.logger.error({ issues: parsed.error.issues }, 'Stored system config invalid; using defaults');
    this.cache = { value, at: Date.now() };
    return value;
  }

  /** Config safe to return to admins: secrets masked. */
  async getMasked(): Promise<SystemConfig> {
    const cfg = structuredClone(await this.get());
    for (const path of SECRET_PATHS) setPath(cfg, path, maskSecret(getPath(cfg, path) as string | null));
    return cfg;
  }

  /** Deep-merge a partial update; masked secret values keep the stored secret. */
  async update(patch: unknown, actorId: string): Promise<SystemConfig> {
    const current = await this.get();
    const next = deepMerge(structuredClone(current), patch);
    // `null` removes an entry from map-style sections (e.g. a provider override → back to defaults).
    const overrides = (next as { verification?: { providers?: Record<string, unknown> } }).verification?.providers;
    if (overrides) for (const [k, v] of Object.entries(overrides)) if (v === null) delete overrides[k];
    for (const path of SECRET_PATHS) {
      if (isMasked(getPath(next, path))) setPath(next, path, getPath(current, path));
    }
    const valid = systemConfigSchema.parse(next);
    const toStore = structuredClone(valid) as SystemConfig;
    for (const path of SECRET_PATHS) {
      const v = getPath(toStore, path);
      if (typeof v === 'string' && v) setPath(toStore, path, encryptSecret(v, this.env.DATA_ENCRYPTION_KEY));
    }
    await this.prisma.$transaction(
      Object.entries(toStore).map(([key, value]) =>
        this.prisma.systemConfig.upsert({
          where: { key },
          create: { key, value: value as object, updatedById: actorId },
          update: { value: value as object, updatedById: actorId },
        }),
      ),
    );
    this.cache = null;
    return this.getMasked();
  }
}

function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
}

function setPath(obj: unknown, path: string, value: unknown): void {
  const keys = path.split('.');
  let o = obj as Record<string, unknown>;
  for (const k of keys.slice(0, -1)) {
    if (typeof o[k] !== 'object' || o[k] === null) return;
    o = o[k] as Record<string, unknown>;
  }
  o[keys[keys.length - 1]] = value;
}
