import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, KeyObject, sign } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ENV, type Env } from '../config/env.ts';
import { AppError } from '../common/errors.ts';
import { decryptSecret, encryptSecret } from '../common/util.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { RuleEngine } from '../parser/rule-engine.ts';
import type { ProviderRule, RuleBundle } from '../parser/rule-types.ts';
import { runFixtures, type Fixture } from './fixtures.ts';

const SIGNING_KEY_CONFIG = 'internal.rulesSigningKey';

/** Content tag of the bundle file (line endings normalized: a Windows checkout must not republish). */
export function bundleFileTag(text: string): string {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n').trim()).digest('hex').slice(0, 16);
}

/**
 * Owns the parser rule bundle: seeds it from rules/bundle/bundle.json, signs every published
 * version with Ed25519 (devices verify before activating) and keeps a compiled engine in memory.
 */
@Injectable()
export class RulesService implements OnModuleInit {
  private readonly logger = new Logger(RulesService.name);
  private engine: RuleEngine | null = null;
  private engineVersion = 0;
  private providerIndex = new Map<string, ProviderRule>();
  private privateKey!: KeyObject;
  private publicKeyRaw!: Buffer;
  keyId = '';

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.loadSigningKey();
    await this.syncFromFile();
    await this.refreshEngine();
  }

  // ---- engine --------------------------------------------------------------------------------------
  async getEngine(): Promise<RuleEngine> {
    const latest = await this.latestVersion();
    if (!this.engine || latest !== this.engineVersion) await this.refreshEngine();
    return this.engine!;
  }

  providerExists(key: string): boolean {
    return this.providerIndex.has(key);
  }

  provider(key: string): ProviderRule | undefined {
    return this.providerIndex.get(key);
  }

  providers(): ProviderRule[] {
    return [...this.providerIndex.values()];
  }

  async latestVersion(): Promise<number> {
    const row = await this.prisma.ruleBundleVersion.findFirst({ orderBy: { version: 'desc' }, select: { version: true } });
    return row?.version ?? 0;
  }

  private async refreshEngine(): Promise<void> {
    const row = await this.prisma.ruleBundleVersion.findFirst({ orderBy: { version: 'desc' } });
    if (!row) return;
    this.engine = RuleEngine.fromJson(row.bundle, (w) => this.logger.warn(w));
    this.engineVersion = row.version;
    this.providerIndex = new Map(this.engine.providers.map((p) => [p.key, p]));
  }

  // ---- serving -------------------------------------------------------------------------------------
  async bundleFor(currentVersion: number | undefined) {
    const row = await this.prisma.ruleBundleVersion.findFirst({ orderBy: { version: 'desc' } });
    if (!row || (currentVersion !== undefined && currentVersion >= row.version)) return null;
    return {
      version: row.version,
      minAppVersion: row.minAppVersion,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      keyId: row.keyId,
      bundle: row.bundle,
      signature: row.signature,
    };
  }

  publicKey() {
    return { keyId: this.keyId, algorithm: 'Ed25519', publicKey: this.publicKeyRaw.toString('base64') };
  }

  // ---- publishing ----------------------------------------------------------------------------------
  /** Validates (compiles + all golden fixtures must pass), signs and stores as version N+1. */
  async publish(bundle: RuleBundle, actorId: string | null, notes?: string) {
    if (!bundle || !Array.isArray(bundle.providers) || bundle.providers.length === 0) {
      throw new AppError('VALIDATION_FAILED', 'Bundle must contain providers');
    }
    const warnings: string[] = [];
    const engine = new RuleEngine(bundle, (w) => warnings.push(w));
    if (warnings.length) throw new AppError('UNPROCESSABLE', 'Bundle has invalid regexes', warnings.map((w) => ({ issue: w })));

    const report = runFixtures(engine, this.loadFixtures());
    if (report.failed.length) {
      throw new AppError(
        'UNPROCESSABLE',
        `${report.failed.length} golden fixture(s) failed; bundle rejected`,
        report.failed.slice(0, 20).map((f) => ({ field: f.id, issue: f.errors.join('; ') })),
      );
    }

    // Phones keep the newest of their built-in bundle and the server's (by patternVersion), so a published
    // version must never be lower than the bundle's own: the APK ships rules/bundle/bundle.json as is.
    const next = Math.max((await this.latestVersion()) + 1, Number(bundle.patternVersion) || 0);
    const text = JSON.stringify({ ...bundle, patternVersion: next });
    const signature = sign(null, Buffer.from(text, 'utf8'), this.privateKey).toString('base64');
    const row = await this.prisma.ruleBundleVersion.create({
      data: {
        version: next,
        bundle: text,
        signature,
        keyId: this.keyId,
        minAppVersion: bundle.minAppVersion ?? 1,
        notes,
        createdById: actorId,
      },
    });
    await this.refreshEngine();
    this.logger.log(`Published rule bundle v${next} (${report.passed} fixtures passed)`);
    return { version: row.version, fixturesPassed: report.passed, createdAt: row.createdAt };
  }

  loadFixtures(): Fixture[] {
    const dir = resolve(this.env.RULES_FIXTURES_DIR);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .flatMap((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Fixture[]);
  }

  /**
   * Publishes rules/bundle/bundle.json whenever its content differs from every version published from it
   * before, so a rule fix merged to main reaches the server and the phones with the next deploy. A bundle
   * published through the admin API stays live until the file changes again. A file that fails the golden
   * fixtures is not published (logged), except that an empty database must get a bundle (startup fails).
   */
  private async syncFromFile(): Promise<void> {
    const path = resolve(this.env.RULES_BUNDLE_PATH);
    const latest = await this.latestVersion();
    if (!existsSync(path)) {
      if (latest === 0) this.logger.error(`No rule bundle in DB and seed file missing at ${path}`);
      return;
    }
    const text = readFileSync(path, 'utf8');
    const tag = `file:${bundleFileTag(text)}`;
    const known = await this.prisma.ruleBundleVersion.findFirst({ where: { notes: { contains: tag } }, select: { version: true } });
    if (known) return;
    try {
      await this.publish(JSON.parse(text) as RuleBundle, null, `Published from rules/bundle/bundle.json (${tag})`);
    } catch (e) {
      // Another replica may have published concurrently (unique version): fine.
      if ((await this.latestVersion()) === 0) throw e;
      if ((await this.prisma.ruleBundleVersion.findFirst({ where: { notes: { contains: tag } } })) === null) {
        this.logger.error(`rules/bundle/bundle.json was not published, v${latest} stays live: ${(e as Error).message}`);
      }
    }
  }

  private async loadSigningKey(): Promise<void> {
    let pem = this.env.RULES_SIGNING_KEY;
    if (!pem) {
      const row = await this.prisma.systemConfig.findUnique({ where: { key: SIGNING_KEY_CONFIG } });
      if (row && typeof row.value === 'string') {
        pem = decryptSecret(row.value, this.env.DATA_ENCRYPTION_KEY);
      } else {
        if (this.env.NODE_ENV === 'production') {
          this.logger.warn('RULES_SIGNING_KEY not set: generating one and storing it in the database. Back it up!');
        }
        const { privateKey } = generateKeyPairSync('ed25519');
        pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
        await this.prisma.systemConfig.upsert({
          where: { key: SIGNING_KEY_CONFIG },
          create: { key: SIGNING_KEY_CONFIG, value: encryptSecret(pem, this.env.DATA_ENCRYPTION_KEY) },
          update: {},
        });
      }
    }
    this.privateKey = pem.includes('BEGIN')
      ? createPrivateKey(pem)
      : createPrivateKey({ key: Buffer.from(pem, 'base64'), format: 'der', type: 'pkcs8' });
    const spki = createPublicKey(this.privateKey).export({ type: 'spki', format: 'der' });
    this.publicKeyRaw = Buffer.from(spki.subarray(spki.length - 32));
    this.keyId = createHash('sha256').update(this.publicKeyRaw).digest('hex').slice(0, 16);
  }
}
