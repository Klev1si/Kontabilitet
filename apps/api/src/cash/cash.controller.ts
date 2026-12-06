import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { BookSchema, CashDocSchema, CashService, ListDocsSchema, RegisterSchema, type CashDocInput } from './cash.service';

const OpenQuery = z.object({ kind: z.enum(['sales', 'purchase']).optional() });
const CancelSchema = z.object({ date: z.iso.date().optional() });

@Controller('businesses/:businessId/cash')
@UseGuards(BusinessGuard)
export class CashController {
  constructor(private readonly cash: CashService) {}

  @Get('registers')
  @RequirePermission('cash.read')
  registers(@Ctx() ctx: BusinessContext) {
    return this.cash.listRegisters(ctx);
  }

  @Post('registers')
  @RequirePermission('cash.manage')
  createRegister(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(RegisterSchema)) body: z.infer<typeof RegisterSchema>) {
    return this.cash.createRegister(ctx, body);
  }

  @Get('registers/:id/book')
  @RequirePermission('cash.read')
  book(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(BookSchema)) q: z.infer<typeof BookSchema>) {
    return this.cash.book(ctx, id, q.from, q.to);
  }

  @Get('open-invoices')
  @RequirePermission('cash.read')
  openInvoices(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(OpenQuery)) q: z.infer<typeof OpenQuery>) {
    return this.cash.listOpenInvoices(ctx, q.kind);
  }

  @Get('documents')
  @RequirePermission('cash.read')
  list(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ListDocsSchema)) q: z.infer<typeof ListDocsSchema>) {
    return this.cash.list(ctx, q);
  }

  @Get('documents/:id')
  @RequirePermission('cash.read')
  get(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.cash.get(ctx, id);
  }

  /** Mandati postohet menjëherë në librin kryesor. */
  @Post('documents')
  @RequirePermission('cash.manage')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(CashDocSchema)) body: CashDocInput) {
    return this.cash.create(ctx, body);
  }

  @Post('documents/:id/cancel')
  @HttpCode(200)
  @RequirePermission('cash.manage')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelSchema)) body: z.infer<typeof CancelSchema>) {
    return this.cash.cancel(ctx, id, body.date);
  }
}
