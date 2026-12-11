import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../common/auth.ts';
import { zBody } from '../common/zod.pipe.ts';
import { SmsGatewayService } from '../delivery/sms/sms-gateway.service.ts';
import { deviceHealthSchema, DevicesService, registerDeviceSchema, updateDeviceSchema } from './devices.service.ts';

const uuid = new ParseUUIDPipe();
const smsResultSchema = z.object({ status: z.enum(['SENT', 'FAILED']), error: z.string().max(500).optional() });

@Controller()
export class DevicesController {
  constructor(
    @Inject(DevicesService) private readonly devices: DevicesService,
    @Inject(SmsGatewayService) private readonly sms: SmsGatewayService,
  ) {}

  @Post('devices')
  register(@CurrentUser() u: AuthUser, @Body(zBody(registerDeviceSchema)) body: z.infer<typeof registerDeviceSchema>) {
    return this.devices.register(u.id, body);
  }

  @Get('devices')
  list(@CurrentUser() u: AuthUser) {
    return this.devices.list(u.id);
  }

  @Patch('devices/:id')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body(zBody(updateDeviceSchema)) body: z.infer<typeof updateDeviceSchema>) {
    return this.devices.update(u.id, id, body);
  }

  @Delete('devices/:id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    await this.devices.remove(u.id, id);
  }

  @Post('devices/:id/heartbeat')
  @HttpCode(200)
  heartbeat(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body(zBody(deviceHealthSchema)) body: z.infer<typeof deviceHealthSchema>) {
    return this.devices.heartbeat(u.id, id, body);
  }

  /** Capture phone reports the outcome of a server-requested SMS (device-as-gateway). */
  @Post('devices/:id/sms-jobs/:jobId/result')
  @HttpCode(204)
  async smsResult(
    @CurrentUser() u: AuthUser,
    @Param('id', uuid) id: string,
    @Param('jobId', uuid) jobId: string,
    @Body(zBody(smsResultSchema)) body: z.infer<typeof smsResultSchema>,
  ) {
    await this.devices.owned(u.id, id);
    await this.sms.deviceJobResult(id, jobId, body.status, body.error);
  }

  @Get('shops/:shopId/devices')
  shopDevices(@CurrentUser() u: AuthUser, @Param('shopId', uuid) shopId: string) {
    return this.devices.shopDevices(shopId, u.id);
  }
}
