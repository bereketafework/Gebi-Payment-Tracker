import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../common/auth.ts';
import { zBody } from '../common/zod.pipe.ts';
import { accountSchema, createShopSchema, inviteSchema, ShopsService, updateShopSchema } from './shops.service.ts';

const uuid = new ParseUUIDPipe({ version: undefined });

@Controller()
export class ShopsController {
  constructor(@Inject(ShopsService) private readonly shops: ShopsService) {}

  @Post('shops')
  create(@CurrentUser() u: AuthUser, @Body(zBody(createShopSchema)) body: z.infer<typeof createShopSchema>) {
    return this.shops.create(u.id, body);
  }

  @Get('shops')
  list(@CurrentUser() u: AuthUser) {
    return this.shops.list(u.id);
  }

  @Get('shops/:shopId')
  get(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string) {
    return this.shops.get(shopId, u.id);
  }

  @Patch('shops/:shopId')
  update(
    @CurrentUser() u: AuthUser,
    @Param('shopId', uuid) shopId: string,
    @Body(zBody(updateShopSchema)) body: z.infer<typeof updateShopSchema>,
  ) {
    return this.shops.update(shopId, u.id, body);
  }

  @Delete('shops/:shopId')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string) {
    await this.shops.remove(shopId, u.id);
  }

  // ---- members ----
  @Get('shops/:shopId/members')
  members(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string) {
    return this.shops.listMembers(shopId, u.id);
  }

  @Post('shops/:shopId/members')
  invite(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Body(zBody(inviteSchema)) body: z.infer<typeof inviteSchema>) {
    return this.shops.invite(shopId, u.id, body);
  }

  @Patch('shops/:shopId/members/:memberId')
  updateMember(
    @CurrentUser() u: AuthUser,
    @Param('shopId', uuid) shopId: string,
    @Param('memberId', uuid) memberId: string,
    @Body(zBody(z.object({ role: z.enum(['OWNER', 'MANAGER', 'CASHIER', 'VIEWER']) }))) body: { role: 'OWNER' | 'MANAGER' | 'CASHIER' | 'VIEWER' },
  ) {
    return this.shops.updateRole(shopId, u.id, memberId, body.role);
  }

  @Delete('shops/:shopId/members/:memberId')
  @HttpCode(204)
  async removeMember(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Param('memberId', uuid) memberId: string) {
    await this.shops.removeMember(shopId, u.id, memberId);
  }

  @Get('shops/:shopId/members/:memberId/rule')
  getRule(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Param('memberId', uuid) memberId: string) {
    return this.shops.getRule(shopId, u.id, memberId);
  }

  @Put('shops/:shopId/members/:memberId/rule')
  putRule(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Param('memberId', uuid) memberId: string, @Body() body: unknown) {
    return this.shops.putRule(shopId, u.id, memberId, body);
  }

  // ---- invitations ----
  @Get('me/invitations')
  invitations(@CurrentUser() u: AuthUser) {
    return this.shops.myInvitations(u.id);
  }

  @Post('invitations/:memberId/accept')
  accept(@CurrentUser() u: AuthUser, @Param('memberId', uuid) memberId: string) {
    return this.shops.respondInvitation(u.id, memberId, true);
  }

  @Post('invitations/:memberId/decline')
  @HttpCode(204)
  async decline(@CurrentUser() u: AuthUser, @Param('memberId', uuid) memberId: string) {
    await this.shops.respondInvitation(u.id, memberId, false);
  }

  // ---- accounts ----
  @Get('shops/:shopId/accounts')
  accounts(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string) {
    return this.shops.listAccounts(shopId, u.id);
  }

  @Post('shops/:shopId/accounts')
  createAccount(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Body(zBody(accountSchema)) body: z.infer<typeof accountSchema>) {
    return this.shops.createAccount(shopId, u.id, body);
  }

  @Patch('shops/:shopId/accounts/:accountId')
  updateAccount(
    @CurrentUser() u: AuthUser,
    @Param('shopId', uuid) shopId: string,
    @Param('accountId', uuid) accountId: string,
    @Body(zBody(accountSchema.partial())) body: Partial<z.infer<typeof accountSchema>>,
  ) {
    return this.shops.updateAccount(shopId, u.id, accountId, body);
  }

  @Delete('shops/:shopId/accounts/:accountId')
  @HttpCode(204)
  async deleteAccount(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Param('accountId', uuid) accountId: string) {
    await this.shops.deleteAccount(shopId, u.id, accountId);
  }

  @Get('shops/:shopId/capture-config')
  captureConfig(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string) {
    return this.shops.captureConfig(shopId, u.id);
  }
}
