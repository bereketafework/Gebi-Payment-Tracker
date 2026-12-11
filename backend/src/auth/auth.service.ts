import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@prisma/client';
import { Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.ts';
import { AppError, conflict, unauthenticated } from '../common/errors.ts';
import { normalizePhone, randomToken, sha256Hex, zPhone } from '../common/util.ts';
import { AuditService } from '../core/audit.service.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { SystemConfigService } from '../core/system-config.service.ts';

const password = z.string().min(8, 'password must be at least 8 characters').max(128);
const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_.]{3,30}$/, 'username: 3-30 chars, letters, digits, _ or .');

export const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  phone: zPhone,
  password,
  email: z.string().trim().toLowerCase().email().optional(),
  username: username.optional(),
});
export const loginSchema = z.object({ identifier: z.string().trim().min(3).max(120), password: z.string().min(1).max(128) });
export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });
export const updateMeSchema = z.object({
  fullName: z.string().trim().min(2).max(100).optional(),
  email: z.string().trim().toLowerCase().email().nullable().optional(),
  username: username.nullable().optional(),
  locale: z.enum(['en', 'am', 'om', 'ti']).optional(),
});
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: password });

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private dummyHash: Promise<string> | null = null;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(ENV) private readonly env: Env,
    @Inject(SystemConfigService) private readonly config: SystemConfigService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async register(input: z.infer<typeof registerSchema>, meta: ClientMeta) {
    const cfg = await this.config.get();
    if (!cfg.registration.open) throw new AppError('FORBIDDEN', 'Registration is closed. Ask an administrator.');
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    const bootstrapAdmin = this.env.ADMIN_BOOTSTRAP_PHONE ? normalizePhone(this.env.ADMIN_BOOTSTRAP_PHONE) : null;
    try {
      const user = await this.prisma.user.create({
        data: {
          fullName: input.fullName,
          phone: input.phone,
          email: input.email ?? null,
          username: input.username ?? null,
          passwordHash,
          isAdmin: bootstrapAdmin !== null && bootstrapAdmin === input.phone,
        },
      });
      await this.audit.log({ actorId: user.id, action: 'auth.register', ip: meta.ip });
      return { user: this.userView(user), tokens: await this.issueTokens(user, randomUUID(), meta) };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const target = String((e.meta?.target as string[] | string | undefined) ?? '');
        throw conflict(`An account with this ${target.includes('email') ? 'email' : target.includes('username') ? 'username' : 'phone number'} already exists`);
      }
      throw e;
    }
  }

  async login(identifier: string, password: string, meta: ClientMeta) {
    const phone = normalizePhone(identifier);
    const id = identifier.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: { OR: [...(phone ? [{ phone }] : []), { email: id }, { username: id }] },
    });
    // Constant-ish time: always run a hash verification.
    const ok = user
      ? await argon2.verify(user.passwordHash, password).catch(() => false)
      : await argon2.verify(await this.getDummyHash(), password).catch(() => false);
    if (!user || !ok || user.disabledAt) {
      await this.audit.log({ actorId: user?.id, action: 'auth.login_failed', ip: meta.ip, data: { identifier: id.slice(0, 3) + '…' } });
      throw unauthenticated('Invalid credentials');
    }
    if (argon2.needsRehash(user.passwordHash)) {
      await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await argon2.hash(password, { type: argon2.argon2id }) } });
    }
    return { user: this.userView(user), tokens: await this.issueTokens(user, randomUUID(), meta) };
  }

  /** Rotating refresh tokens with reuse detection: replaying a rotated token revokes its whole family. */
  async refresh(refreshToken: string, meta: ClientMeta) {
    const hash = sha256Hex(refreshToken);
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hash }, include: { user: true } });
    if (!row) throw unauthenticated('Invalid refresh token');
    if (row.revokedAt || row.rotatedAt) {
      if (row.rotatedAt && !row.revokedAt && Date.now() - row.rotatedAt.getTime() < 10_000) {
        // Benign race: two parallel refreshes from the same client within 10 s.
        throw unauthenticated('Refresh token already used');
      }
      await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ actorId: row.userId, action: 'auth.refresh_reuse_detected', ip: meta.ip });
      this.logger.warn(`Refresh token reuse detected for user ${row.userId}; family revoked`);
      throw unauthenticated('Refresh token reuse detected; please sign in again');
    }
    if (row.expiresAt < new Date() || row.user.disabledAt) throw unauthenticated('Refresh token expired');
    await this.prisma.refreshToken.update({ where: { id: row.id }, data: { rotatedAt: new Date() } });
    return { tokens: await this.issueTokens(row.user, row.familyId, meta) };
  }

  async logout(refreshToken: string): Promise<void> {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256Hex(refreshToken) } });
    if (row) {
      await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    return this.userView(user);
  }

  async updateMe(userId: string, input: z.infer<typeof updateMeSchema>) {
    try {
      const user = await this.prisma.user.update({ where: { id: userId }, data: input });
      return this.userView(user);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw conflict('Email or username already taken');
      throw e;
    }
  }

  async changePassword(userId: string, current: string, next: string, meta: ClientMeta) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await argon2.verify(user.passwordHash, current).catch(() => false))) throw unauthenticated('Current password is incorrect');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await argon2.hash(next, { type: argon2.argon2id }) } }),
      this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.log({ actorId: userId, action: 'auth.password_changed', ip: meta.ip });
  }

  /** Privacy-preserving search: exact phone / exact email / username prefix (≥3). Never lists by name. */
  async search(q: string, requesterId: string) {
    const term = q.trim();
    if (term.length < 3) return [];
    const phone = normalizePhone(term);
    const lower = term.toLowerCase();
    const users = await this.prisma.user.findMany({
      where: {
        disabledAt: null,
        id: { not: requesterId },
        OR: [...(phone ? [{ phone }] : []), { email: lower }, { username: { startsWith: lower } }],
      },
      take: 10,
      orderBy: { createdAt: 'asc' },
    });
    return users.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      username: u.username,
      phoneMasked: `${u.phone.slice(0, 5)}****${u.phone.slice(-4)}`,
    }));
  }

  /** A real hash to verify against for unknown users, so response time does not reveal account existence. */
  private getDummyHash(): Promise<string> {
    this.dummyHash ??= argon2.hash(randomToken(16), { type: argon2.argon2id });
    return this.dummyHash;
  }

  userView(u: User) {
    return {
      id: u.id,
      fullName: u.fullName,
      username: u.username,
      phone: u.phone,
      email: u.email,
      isAdmin: u.isAdmin,
      locale: u.locale,
      createdAt: u.createdAt,
    };
  }

  private async issueTokens(user: User, familyId: string, meta: ClientMeta) {
    const accessToken = await this.jwt.signAsync(
      { sub: user.id, adm: user.isAdmin || undefined, typ: 'access' },
      { expiresIn: this.env.JWT_ACCESS_TTL_SECONDS },
    );
    const refreshToken = randomToken(32);
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: sha256Hex(refreshToken),
        expiresAt: new Date(Date.now() + this.env.REFRESH_TTL_DAYS * 86_400_000),
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 300),
      },
    });
    return { accessToken, refreshToken, expiresIn: this.env.JWT_ACCESS_TTL_SECONDS };
  }
}
