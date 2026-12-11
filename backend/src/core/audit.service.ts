import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service.ts';

export interface AuditEntry {
  actorId?: string | null;
  shopId?: string | null;
  action: string;
  entity?: string;
  entityId?: string;
  data?: Record<string, unknown>;
  ip?: string;
}

/** Append-only audit trail (who changed rules/roles/settings, who verified what). Never throws. */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async log(e: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: e.actorId ?? null,
          shopId: e.shopId ?? null,
          action: e.action,
          entity: e.entity,
          entityId: e.entityId,
          data: (e.data ?? undefined) as object | undefined,
          ip: e.ip,
        },
      });
    } catch (err) {
      this.logger.warn(`Audit write failed for ${e.action}: ${(err as Error).message}`);
    }
  }
}
