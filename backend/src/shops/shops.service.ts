import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, Role, Shop, ShopAccount, ShopMember, User } from '@prisma/client';
import { z } from 'zod';
import { AppError, badRequest, conflict, forbidden, notFound } from '../common/errors.ts';
import { deepMerge, maskPhone } from '../common/util.ts';
import { AuditService } from '../core/audit.service.ts';
import { PrismaService } from '../core/prisma.service.ts';
import { RealtimePublisher } from '../realtime/realtime.publisher.ts';
import { RulesService } from '../rules/rules.service.ts';
import {
  DEFAULT_OWNER_RULE,
  DEFAULT_SHOP_SETTINGS,
  DEFAULT_STAFF_RULE,
  memberAccess,
  resolveShareRule,
  resolveShopSettings,
  ShareRule,
  shareRuleSchema,
  shopSettingsSchema,
} from './shop-domain.ts';
import { isManager, ShopAccessService } from './shop-access.service.ts';

export const createShopSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).optional(),
});
export const updateShopSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});
export const inviteSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(['OWNER', 'MANAGER', 'CASHIER', 'VIEWER']),
  rule: z.record(z.string(), z.unknown()).optional(),
});
export const accountSchema = z.object({
  provider: z.string().min(1).max(40),
  label: z.string().trim().min(1).max(60),
  accountSuffix: z.string().regex(/^[0-9]{2,16}$/, 'digits only (2-16)').nullable().optional(),
  holderName: z.string().trim().max(120).nullable().optional(),
  active: z.boolean().optional(),
});

type MemberWithUser = ShopMember & { user: Pick<User, 'id' | 'fullName' | 'username' | 'phone'> };

@Injectable()
export class ShopsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ShopAccessService) private readonly access: ShopAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RealtimePublisher) private readonly rt: RealtimePublisher,
    @Inject(RulesService) private readonly rules: RulesService,
  ) {}

  // ---- shops ------------------------------------------------------------------------------------
  async create(userId: string, input: z.infer<typeof createShopSchema>) {
    const shop = await this.prisma.$transaction(async (tx) => {
      const s = await tx.shop.create({
        data: { name: input.name, description: input.description, ownerId: userId, settings: DEFAULT_SHOP_SETTINGS as object },
      });
      await tx.shopMember.create({
        data: { shopId: s.id, userId, role: 'OWNER', status: 'ACTIVE', acceptedAt: new Date(), rule: DEFAULT_OWNER_RULE as object },
      });
      return s;
    });
    await this.audit.log({ actorId: userId, shopId: shop.id, action: 'shop.create', entity: 'Shop', entityId: shop.id });
    return this.view(shop, 'OWNER');
  }

  async list(userId: string) {
    const memberships = await this.prisma.shopMember.findMany({
      where: { userId, status: 'ACTIVE', shop: { deletedAt: null } },
      include: { shop: true },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((m) => this.view(m.shop, m.role));
  }

  async get(shopId: string, userId: string) {
    const m = await this.access.requireMember(shopId, userId);
    const shop = await this.prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    return this.view(shop, m.role);
  }

  async update(shopId: string, userId: string, input: z.infer<typeof updateShopSchema>) {
    const m = await this.access.requireManager(shopId, userId);
    const shop = await this.prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    let settings = resolveShopSettings(shop.settings);
    if (input.settings) {
      const parsed = shopSettingsSchema.safeParse(deepMerge(structuredClone(settings), input.settings));
      if (!parsed.success) {
        throw new AppError(
          'VALIDATION_FAILED',
          parsed.error.issues[0]?.message ?? 'Invalid settings',
          parsed.error.issues.map((i) => ({ field: `settings.${i.path.join('.')}`, issue: i.message })),
        );
      }
      // The shop-wide sharing rule binds managers too: only owners may change it.
      if (m.role !== 'OWNER' && JSON.stringify(parsed.data.sharing) !== JSON.stringify(settings.sharing)) {
        throw forbidden('Only an owner can change the rules for everyone in the shop');
      }
      settings = parsed.data;
    }
    const updated = await this.prisma.shop.update({
      where: { id: shopId },
      data: {
        name: input.name,
        description: input.description === undefined ? undefined : input.description,
        settings: settings as object,
      },
    });
    await this.audit.log({ actorId: userId, shopId, action: 'shop.update', entity: 'Shop', entityId: shopId, data: input as Record<string, unknown> });
    return this.view(updated, m.role);
  }

  async remove(shopId: string, userId: string) {
    await this.access.requireRole(shopId, userId, ['OWNER']);
    await this.prisma.$transaction([
      this.prisma.shop.update({ where: { id: shopId }, data: { deletedAt: new Date() } }),
      this.prisma.device.updateMany({ where: { captureShopId: shopId }, data: { captureShopId: null } }),
    ]);
    await this.audit.log({ actorId: userId, shopId, action: 'shop.delete', entity: 'Shop', entityId: shopId });
  }

  view(shop: Shop, myRole: Role) {
    return {
      id: shop.id,
      name: shop.name,
      description: shop.description,
      myRole,
      createdAt: shop.createdAt,
      settings: resolveShopSettings(shop.settings),
    };
  }

  // ---- members -----------------------------------------------------------------------------------
  async listMembers(shopId: string, userId: string) {
    const me = await this.access.requireMember(shopId, userId);
    const members = await this.prisma.shopMember.findMany({
      where: { shopId, status: { in: ['ACTIVE', 'INVITED'] } },
      include: { user: { select: { id: true, fullName: true, username: true, phone: true } } },
      orderBy: { createdAt: 'asc' },
    });
    // Non-managers only see the member list, not other people's rules.
    return members.map((m) => this.memberView(m, isManager(me.role) || m.userId === userId));
  }

  async invite(shopId: string, actorId: string, input: z.infer<typeof inviteSchema>) {
    const actor = await this.access.requireManager(shopId, actorId);
    if (actor.role === 'MANAGER' && (input.role === 'OWNER' || input.role === 'MANAGER')) {
      throw forbidden('Managers can only invite cashiers and viewers');
    }
    const user = await this.prisma.user.findUnique({ where: { id: input.userId } });
    if (!user || user.disabledAt) throw notFound('User');

    const base = input.role === 'OWNER' || input.role === 'MANAGER' ? DEFAULT_OWNER_RULE : DEFAULT_STAFF_RULE;
    const rule = this.validateRule(deepMerge(structuredClone(base), input.rule ?? {}));
    const existing = await this.prisma.shopMember.findUnique({ where: { shopId_userId: { shopId, userId: input.userId } } });
    if (existing && (existing.status === 'ACTIVE' || existing.status === 'INVITED')) {
      throw conflict('User is already a member or has a pending invitation');
    }
    const member = existing
      ? await this.prisma.shopMember.update({
          where: { id: existing.id },
          data: { role: input.role, status: 'INVITED', rule: rule as object, invitedById: actorId, acceptedAt: null },
          include: { user: { select: { id: true, fullName: true, username: true, phone: true } } },
        })
      : await this.prisma.shopMember.create({
          data: { shopId, userId: input.userId, role: input.role, status: 'INVITED', rule: rule as object, invitedById: actorId },
          include: { user: { select: { id: true, fullName: true, username: true, phone: true } } },
        });
    const shop = await this.prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    await this.rt.toUser(input.userId, 'member.invited', { member: this.memberView(member, true), shop: this.view(shop, input.role) });
    await this.audit.log({ actorId, shopId, action: 'member.invite', entity: 'ShopMember', entityId: member.id, data: { userId: input.userId, role: input.role } });
    return this.memberView(member, true);
  }

  async updateRole(shopId: string, actorId: string, memberId: string, role: Role) {
    const actor = await this.access.requireManager(shopId, actorId);
    const target = await this.findMember(shopId, memberId);
    if (actor.role === 'MANAGER' && (isManager(target.role) || isManager(role))) {
      throw forbidden('Managers cannot change owner/manager roles');
    }
    if (target.role === 'OWNER' && role !== 'OWNER') await this.ensureAnotherOwner(shopId, target.id);
    const updated = await this.prisma.shopMember.update({
      where: { id: memberId },
      data: { role },
      include: { user: { select: { id: true, fullName: true, username: true, phone: true } } },
    });
    await this.audit.log({ actorId, shopId, action: 'member.role', entity: 'ShopMember', entityId: memberId, data: { from: target.role, to: role } });
    return this.memberView(updated, true);
  }

  async removeMember(shopId: string, actorId: string, memberId: string) {
    const target = await this.findMember(shopId, memberId);
    if (target.userId !== actorId) {
      const actor = await this.access.requireManager(shopId, actorId);
      if (actor.role === 'MANAGER' && isManager(target.role)) throw forbidden('Managers cannot remove owners/managers');
    }
    if (target.role === 'OWNER') await this.ensureAnotherOwner(shopId, target.id);
    await this.prisma.shopMember.update({ where: { id: memberId }, data: { status: 'REMOVED' } });
    await this.audit.log({ actorId, shopId, action: 'member.remove', entity: 'ShopMember', entityId: memberId });
  }

  async getRule(shopId: string, actorId: string, memberId: string): Promise<ShareRule> {
    const target = await this.findMember(shopId, memberId);
    if (target.userId !== actorId) await this.access.requireManager(shopId, actorId);
    return resolveShareRule(target.rule, isManager(target.role) ? DEFAULT_OWNER_RULE : DEFAULT_STAFF_RULE);
  }

  async putRule(shopId: string, actorId: string, memberId: string, body: unknown): Promise<ShareRule> {
    const target = await this.findMember(shopId, memberId);
    const actor = await this.access.requireMember(shopId, actorId);
    const self = target.userId === actorId;
    if (!self && !isManager(actor.role)) throw forbidden();
    const rule = this.validateRule(body);
    // Staff may tune their own channels/quiet hours but not widen what they are allowed to see.
    if (self && !isManager(actor.role)) {
      const current = resolveShareRule(target.rule);
      Object.assign(rule, {
        directions: current.directions,
        minAmount: current.minAmount,
        maxAmount: current.maxAmount,
        providers: current.providers,
        accountIds: current.accountIds,
        fields: current.fields,
      });
    }
    await this.prisma.shopMember.update({ where: { id: memberId }, data: { rule: rule as object } });
    await this.audit.log({ actorId, shopId, action: 'member.rule', entity: 'ShopMember', entityId: memberId, data: rule as unknown as Record<string, unknown> });
    return rule;
  }

  async myInvitations(userId: string) {
    const invites = await this.prisma.shopMember.findMany({
      where: { userId, status: 'INVITED', shop: { deletedAt: null } },
      include: { shop: true, user: { select: { id: true, fullName: true, username: true, phone: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return invites.map((m) => ({ ...this.memberView(m, true), shop: this.view(m.shop, m.role) }));
  }

  async respondInvitation(userId: string, memberId: string, accept: boolean) {
    const m = await this.prisma.shopMember.findUnique({
      where: { id: memberId },
      include: { user: { select: { id: true, fullName: true, username: true, phone: true } } },
    });
    if (!m || m.userId !== userId || m.status !== 'INVITED') throw notFound('Invitation');
    const updated = await this.prisma.shopMember.update({
      where: { id: memberId },
      data: accept ? { status: 'ACTIVE', acceptedAt: new Date() } : { status: 'DECLINED' },
      include: { user: { select: { id: true, fullName: true, username: true, phone: true } } },
    });
    await this.audit.log({ actorId: userId, shopId: m.shopId, action: accept ? 'member.accept' : 'member.decline', entity: 'ShopMember', entityId: memberId });
    return this.memberView(updated, true);
  }

  // ---- accounts ----------------------------------------------------------------------------------
  async listAccounts(shopId: string, userId: string): Promise<ShopAccount[]> {
    await this.access.requireMember(shopId, userId);
    return this.prisma.shopAccount.findMany({ where: { shopId }, orderBy: { createdAt: 'asc' } });
  }

  async createAccount(shopId: string, userId: string, input: z.infer<typeof accountSchema>) {
    await this.access.requireManager(shopId, userId);
    if (!this.rules.providerExists(input.provider)) throw badRequest(`Unknown provider '${input.provider}'`);
    const acc = await this.prisma.shopAccount.create({
      data: {
        shopId,
        provider: input.provider,
        label: input.label,
        accountSuffix: input.accountSuffix ?? null,
        holderName: input.holderName ?? null,
        active: input.active ?? true,
      },
    });
    await this.audit.log({ actorId: userId, shopId, action: 'account.create', entity: 'ShopAccount', entityId: acc.id });
    return acc;
  }

  async updateAccount(shopId: string, userId: string, accountId: string, input: Partial<z.infer<typeof accountSchema>>) {
    await this.access.requireManager(shopId, userId);
    const acc = await this.prisma.shopAccount.findFirst({ where: { id: accountId, shopId } });
    if (!acc) throw notFound('Account');
    return this.prisma.shopAccount.update({ where: { id: accountId }, data: input as Prisma.ShopAccountUpdateInput });
  }

  async deleteAccount(shopId: string, userId: string, accountId: string) {
    await this.access.requireManager(shopId, userId);
    const res = await this.prisma.shopAccount.deleteMany({ where: { id: accountId, shopId } });
    if (res.count === 0) throw notFound('Account');
  }

  // ---- capture config for the owner's phone (offline SMS fallback) --------------------------------
  async captureConfig(shopId: string, userId: string) {
    await this.access.requireManager(shopId, userId);
    const [shop, accounts, members] = await Promise.all([
      this.prisma.shop.findUniqueOrThrow({ where: { id: shopId } }),
      this.prisma.shopAccount.findMany({ where: { shopId, active: true } }),
      this.prisma.shopMember.findMany({
        where: { shopId, status: 'ACTIVE' },
        include: { user: { select: { id: true, fullName: true, phone: true } } },
      }),
    ]);
    const settings = resolveShopSettings(shop.settings);
    return {
      shopId,
      shopName: shop.name,
      settings,
      accounts,
      // The phone's offline SMS fallback applies these rules itself: send them already narrowed by the policy.
      recipients: members.map((m) => {
        const { rule } = memberAccess(m.role, m.rule, settings.sharing);
        return { userId: m.userId, fullName: m.user.fullName, role: m.role, smsPhone: rule.smsPhone ?? m.user.phone, rule };
      }),
      ruleBundleVersion: await this.rules.latestVersion(),
      updatedAt: new Date(Math.max(shop.updatedAt.getTime(), ...members.map((m) => m.updatedAt.getTime()))),
    };
  }

  // ---- helpers -------------------------------------------------------------------------------------
  private validateRule(body: unknown): ShareRule {
    const parsed = shareRuleSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        'VALIDATION_FAILED',
        parsed.error.issues[0]?.message ?? 'Invalid rule',
        parsed.error.issues.map((i) => ({ field: i.path.join('.'), issue: i.message })),
      );
    }
    return parsed.data;
  }

  private async findMember(shopId: string, memberId: string) {
    const m = await this.prisma.shopMember.findFirst({ where: { id: memberId, shopId, status: { in: ['ACTIVE', 'INVITED'] } } });
    if (!m) throw notFound('Member');
    return m;
  }

  private async ensureAnotherOwner(shopId: string, excludingMemberId: string) {
    const owners = await this.prisma.shopMember.count({
      where: { shopId, role: 'OWNER', status: 'ACTIVE', id: { not: excludingMemberId } },
    });
    if (owners === 0) throw conflict('A shop must keep at least one owner');
  }

  memberView(m: MemberWithUser, includeRule: boolean) {
    return {
      id: m.id,
      shopId: m.shopId,
      user: { id: m.user.id, fullName: m.user.fullName, username: m.user.username, phoneMasked: maskPhone(m.user.phone) },
      role: m.role,
      status: m.status,
      invitedBy: m.invitedById,
      createdAt: m.createdAt,
      rule: includeRule ? resolveShareRule(m.rule, isManager(m.role) ? DEFAULT_OWNER_RULE : DEFAULT_STAFF_RULE) : null,
    };
  }
}
