import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { AllocateSchema, CancelPaymentSchema, PaymentListQuery, PaymentSchema, PaymentsService, type PaymentInput } from './payments.service';

@Controller('businesses/:businessId/payments')
@UseGuards(BusinessGuard)
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get()
  @RequirePermission('payments.read')
  list(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(PaymentListQuery)) q: z.infer<typeof PaymentListQuery>) {
    return this.payments.list(ctx, q);
  }

  @Get(':id')
  @RequirePermission('payments.read')
  get(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(ctx, id);
  }

  @Post()
  @RequirePermission('payments.create')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(PaymentSchema)) body: PaymentInput) {
    return this.payments.create(ctx, body);
  }

  @Post(':id/allocations')
  @HttpCode(200)
  @RequirePermission('payments.create')
  allocate(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(AllocateSchema)) body: z.infer<typeof AllocateSchema>) {
    return this.payments.allocate(ctx, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('payments.cancel')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelPaymentSchema)) body: z.infer<typeof CancelPaymentSchema>) {
    return this.payments.cancel(ctx, id, body);
  }
}
