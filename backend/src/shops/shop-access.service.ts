import { Inject, Injectable } from '@nestjs/common';
import type { Role, ShopMember } from '@prisma/client';
import { forbidden, notFound } from '../common/errors.ts';
import { PrismaService } from '../core/prisma.service.ts';

export const MANAGE_ROLES: Role[] = ['OWNER', 'MANAGER'];
export const isManager = (role: Role) => role === 'OWNER' || role === 'MANAGER';

/** Central authorization for shop-scoped resources. */
@Injectable()
export class ShopAccessService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Active membership or 404 (we do not reveal that a shop exists to non-members). */
  async requireMember(shopId: string, userId: string): Promise<ShopMember> {
    const m = await this.prisma.shopMember.findUnique({ where: { shopId_userId: { shopId, userId } } });
    if (!m || m.status !== 'ACTIVE') throw notFound('Shop');
    const shop = await this.prisma.shop.findUnique({ where: { id: shopId }, select: { deletedAt: true } });
    if (!shop || shop.deletedAt) throw notFound('Shop');
    return m;
  }

  async requireRole(shopId: string, userId: string, roles: Role[]): Promise<ShopMember> {
    const m = await this.requireMember(shopId, userId);
    if (!roles.includes(m.role)) throw forbidden(`Requires role: ${roles.join(' or ')}`);
    return m;
  }

  requireManager(shopId: string, userId: string): Promise<ShopMember> {
    return this.requireRole(shopId, userId, MANAGE_ROLES);
  }
}
