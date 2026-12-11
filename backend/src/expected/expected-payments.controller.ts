import { Body, Controller, Delete, Get, Inject, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import type { ExpectedStatus } from '@prisma/client';
import { AuthUser, CurrentUser } from '../common/auth.ts';
import { badRequest } from '../common/errors.ts';
import { zBody } from '../common/zod.pipe.ts';
import { CreateExpected, createExpectedSchema, ExpectedPaymentsService } from './expected-payments.service.ts';

const uuid = new ParseUUIDPipe();
const STATUSES: ExpectedStatus[] = ['OPEN', 'MATCHED', 'EXPIRED', 'CANCELLED'];

@Controller('shops/:shopId/expected-payments')
export class ExpectedPaymentsController {
  constructor(@Inject(ExpectedPaymentsService) private readonly expected: ExpectedPaymentsService) {}

  @Post()
  create(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Body(zBody(createExpectedSchema)) body: CreateExpected) {
    return this.expected.create(shopId, u.id, body);
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Query('status') status?: string) {
    if (status && !STATUSES.includes(status as ExpectedStatus)) throw badRequest(`status must be one of ${STATUSES.join(', ')}`);
    return this.expected.list(shopId, u.id, status as ExpectedStatus | undefined);
  }

  @Delete(':id')
  cancel(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string, @Param('id', uuid) id: string) {
    return this.expected.cancel(shopId, id, u.id);
  }
}
