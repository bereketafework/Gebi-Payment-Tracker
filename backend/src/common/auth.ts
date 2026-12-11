import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { forbidden, unauthenticated } from './errors.ts';

export interface AuthUser {
  id: string;
  isAdmin: boolean;
}

export interface AccessTokenPayload {
  sub: string;
  adm?: boolean;
  typ: 'access';
}

const IS_PUBLIC = 'isPublic';
const IS_ADMIN = 'isAdmin';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const AdminOnly = () => SetMetadata(IS_ADMIN, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
  if (!req.user) throw unauthenticated();
  return req.user;
});

/** Global guard: every route requires a valid access token unless decorated with @Public(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(JwtService) private readonly jwt: JwtService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets);
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;

    if (!token) {
      if (isPublic) return true;
      throw unauthenticated();
    }
    const user = await verifyAccessToken(this.jwt, token);
    if (!user) {
      if (isPublic) return true;
      throw unauthenticated('Invalid or expired access token');
    }
    req.user = user;
    if (this.reflector.getAllAndOverride<boolean>(IS_ADMIN, targets) && !user.isAdmin) {
      throw forbidden('Administrator access required');
    }
    return true;
  }
}

export async function verifyAccessToken(jwt: JwtService, token: string): Promise<AuthUser | null> {
  try {
    const p = await jwt.verifyAsync<AccessTokenPayload>(token);
    if (p.typ !== 'access' || !p.sub) return null;
    return { id: p.sub, isAdmin: !!p.adm };
  } catch {
    return null;
  }
}
