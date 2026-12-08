import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { BankConnectionsService, ConnectSchema, RenewSchema } from './bank-connections.service';

@Controller('businesses/:businessId/bank')
@UseGuards(BusinessGuard)
export class BankConnectionsController {
  constructor(private readonly connections: BankConnectionsService) {}

  @Get('connectors')
  @RequirePermission('bank.read')
  connectors() {
    return this.connections.connectors();
  }

  @Get('connections')
  @RequirePermission('bank.read')
  list(@Ctx() ctx: BusinessContext) {
    return this.connections.list(ctx);
  }

  @Post('accounts/:id/connection')
  @RequirePermission('bank.manage')
  connect(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ConnectSchema)) body: z.infer<typeof ConnectSchema>) {
    return this.connections.connect(ctx, id, body);
  }

  @Post('connections/:id/sync')
  @HttpCode(200)
  @RequirePermission('bank.manage')
  sync(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.sync(ctx, id);
  }

  @Post('connections/:id/renew')
  @HttpCode(200)
  @RequirePermission('bank.manage')
  renew(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(RenewSchema)) body: z.infer<typeof RenewSchema>) {
    return this.connections.renew(ctx, id, body);
  }

  @Post('connections/:id/pause')
  @HttpCode(200)
  @RequirePermission('bank.manage')
  pause(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.setPaused(ctx, id, true);
  }

  @Post('connections/:id/resume')
  @HttpCode(200)
  @RequirePermission('bank.manage')
  resume(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.setPaused(ctx, id, false);
  }

  @Delete('connections/:id')
  @RequirePermission('bank.manage')
  disconnect(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.disconnect(ctx, id);
  }
}
