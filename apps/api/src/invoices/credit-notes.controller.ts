import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { CancelCreditNoteSchema, CreditNoteSchema, CreditNotesService, ListCreditNotesSchema, type CreditNoteInput } from './credit-notes.service';

@Controller('businesses/:businessId/credit-notes')
@UseGuards(BusinessGuard)
export class CreditNotesController {
  constructor(private readonly notes: CreditNotesService) {}

  @Get()
  @RequirePermission('invoices.read')
  list(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ListCreditNotesSchema)) q: z.infer<typeof ListCreditNotesSchema>) {
    return this.notes.list(ctx, q);
  }

  @Get(':id')
  @RequirePermission('invoices.read')
  get(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.notes.get(ctx, id);
  }

  @Post()
  @RequirePermission('invoices.issue')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(CreditNoteSchema)) body: CreditNoteInput) {
    return this.notes.create(ctx, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelCreditNoteSchema)) body: z.infer<typeof CancelCreditNoteSchema>) {
    return this.notes.cancel(ctx, id, body.date);
  }
}
