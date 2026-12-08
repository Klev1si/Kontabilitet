import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { FiscalOfflineService, SyncSchema } from './fiscal-offline.service';

@Controller('businesses/:businessId/fiscal/offline')
@UseGuards(BusinessGuard)
export class FiscalOfflineController {
  constructor(private readonly svc: FiscalOfflineService) {}

  /** Dërgon shitjet e ruajtura pa lidhje; përgjigjja ka rezultatin për secilën (200 edhe kur disa dështojnë). */
  @Post('sync')
  @HttpCode(200)
  @RequirePermission('fiscal.issue')
  sync(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(SyncSchema)) body: z.infer<typeof SyncSchema>) {
    return this.svc.sync(ctx, body.sales);
  }
}
