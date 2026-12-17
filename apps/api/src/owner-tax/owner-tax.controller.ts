import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { CancelPaymentSchema, OwnerTaxService, PaymentSchema, SettingsSchema, YearQuery, type SettingsInput } from './owner-tax.service';

/** Detyrimet personale të pronarit të biznesit individual: TAP (IS / IL / PD) dhe kontributet pensionale. */
@Controller('businesses/:businessId/owner-tax')
@UseGuards(BusinessGuard)
export class OwnerTaxController {
  constructor(private readonly ownerTax: OwnerTaxService) {}

  @Get('settings')
  @RequirePermission('reports.read')
  settings(@Ctx() ctx: BusinessContext) {
    return this.ownerTax.getSettings(ctx);
  }

  @Put('settings')
  @RequirePermission('business.manage')
  saveSettings(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(SettingsSchema)) body: SettingsInput) {
    return this.ownerTax.saveSettings(ctx, body);
  }

  @Get('overview')
  @RequirePermission('reports.read')
  overview(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(YearQuery)) q: z.infer<typeof YearQuery>) {
    return this.ownerTax.overview(ctx, q.year);
  }

  @Post('payments')
  @RequirePermission('journal.post')
  pay(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(PaymentSchema)) body: z.infer<typeof PaymentSchema>) {
    return this.ownerTax.createPayment(ctx, body);
  }

  @Post('payments/:id/cancel')
  @RequirePermission('journal.reverse')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelPaymentSchema)) body: z.infer<typeof CancelPaymentSchema>) {
    return this.ownerTax.cancelPayment(ctx, id, body);
  }
}
