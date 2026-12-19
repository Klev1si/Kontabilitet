import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { CustomsSchema, CustomsService, ListCustomsSchema, type CustomsInput } from './customs.service';

const CancelSchema = z.object({ date: z.iso.date().optional() });

@Controller('businesses/:businessId/customs')
@UseGuards(BusinessGuard)
export class CustomsController {
  constructor(private readonly customs: CustomsService) {}

  @Get()
  @RequirePermission('invoices.read')
  list(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ListCustomsSchema)) q: z.infer<typeof ListCustomsSchema>) {
    return this.customs.list(ctx, q);
  }

  /** Deklarata postohet menjëherë në librin kryesor, si lëshimi i faturës. */
  @Post()
  @RequirePermission('invoices.issue')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(CustomsSchema)) body: CustomsInput) {
    return this.customs.create(ctx, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelSchema)) body: z.infer<typeof CancelSchema>) {
    return this.customs.cancel(ctx, id, body.date);
  }
}
