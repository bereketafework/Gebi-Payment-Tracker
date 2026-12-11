import { Body, Controller, Get, HttpCode, Inject, Patch, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, Public } from '../common/auth.ts';
import { zBody } from '../common/zod.pipe.ts';
import {
  AuthService,
  changePasswordSchema,
  ClientMeta,
  loginSchema,
  refreshSchema,
  registerSchema,
  updateMeSchema,
} from './auth.service.ts';

const meta = (req: Request): ClientMeta => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

@Controller()
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('auth/register')
  register(@Req() req: Request, @Body(zBody(registerSchema)) body: z.infer<typeof registerSchema>) {
    return this.auth.register(body, meta(req));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('auth/login')
  @HttpCode(200)
  login(@Req() req: Request, @Body(zBody(loginSchema)) body: z.infer<typeof loginSchema>) {
    return this.auth.login(body.identifier, body.password, meta(req));
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('auth/refresh')
  @HttpCode(200)
  refresh(@Req() req: Request, @Body(zBody(refreshSchema)) body: z.infer<typeof refreshSchema>) {
    return this.auth.refresh(body.refreshToken, meta(req));
  }

  @Public()
  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Body(zBody(refreshSchema)) body: z.infer<typeof refreshSchema>) {
    await this.auth.logout(body.refreshToken);
  }

  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return this.auth.me(u.id);
  }

  @Patch('me')
  updateMe(@CurrentUser() u: AuthUser, @Body(zBody(updateMeSchema)) body: z.infer<typeof updateMeSchema>) {
    return this.auth.updateMe(u.id, body);
  }

  @Post('me/password')
  @HttpCode(204)
  async changePassword(@Req() req: Request, @CurrentUser() u: AuthUser, @Body(zBody(changePasswordSchema)) body: z.infer<typeof changePasswordSchema>) {
    await this.auth.changePassword(u.id, body.currentPassword, body.newPassword, meta(req));
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('users/search')
  search(@CurrentUser() u: AuthUser, @Query('q') q = '') {
    return this.auth.search(q, u.id);
  }
}
