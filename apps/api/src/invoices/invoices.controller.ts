import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { InvoiceSchema, InvoicesService, ListInvoicesSchema, PartnerSchema, type InvoiceInput, type PartnerInput } from './invoices.service';

const PartnerQuery = z.object({ role: z.enum(['customer', 'supplier']).optional(), q: z.string().trim().max(100).optional() });
const CancelSchema = z.object({ date: z.iso.date().optional() });

@Controller('businesses/:businessId')
@UseGuards(BusinessGuard)
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get('partners')
  @RequirePermission('invoices.read')
  partners(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(PartnerQuery)) q: z.infer<typeof PartnerQuery>) {
    return this.invoices.listPartners(ctx, q.role, q.q);
  }

  @Post('partners')
  @RequirePermission('partners.manage')
  createPartner(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(PartnerSchema)) body: PartnerInput) {
    return this.invoices.createPartner(ctx, body);
  }

  @Put('partners/:id')
  @RequirePermission('partners.manage')
  updatePartner(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(PartnerSchema)) body: PartnerInput) {
    return this.invoices.updatePartner(ctx, id, body);
  }

  @Get('payments')
  @RequirePermission('invoices.read')
  payments(@Ctx() ctx: BusinessContext, @Query('page', new ZodPipe(z.coerce.number().int().min(1).max(100000).default(1))) page: number) {
    return this.invoices.payments(ctx, page);
  }

  @Get('invoices')
  @RequirePermission('invoices.read')
  list(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(ListInvoicesSchema)) q: z.infer<typeof ListInvoicesSchema>) {
    return this.invoices.list(ctx, q);
  }

  @Get('invoices/check-number')
  @RequirePermission('invoices.read')
  checkNumber(@Ctx() ctx: BusinessContext, @Query('number', new ZodPipe(z.string().trim().min(1).max(50))) number: string) {
    return this.invoices.checkSalesNumber(ctx, number);
  }

  @Get('invoices/:id')
  @RequirePermission('invoices.read')
  get(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.get(ctx, id);
  }

  @Post('invoices')
  @RequirePermission('invoices.create')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(InvoiceSchema)) body: InvoiceInput) {
    return this.invoices.create(ctx, body);
  }

  @Put('invoices/:id')
  @RequirePermission('invoices.create')
  update(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(InvoiceSchema)) body: InvoiceInput) {
    return this.invoices.update(ctx, id, body);
  }

  @Delete('invoices/:id')
  @HttpCode(204)
  @RequirePermission('invoices.create')
  remove(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.remove(ctx, id);
  }

  @Post('invoices/:id/issue')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  issue(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body('stockConfirmation') confirmation?: string, @Body('creditConfirmation') credit?: string) {
    return this.invoices.issue(ctx, id, confirmation, credit);
  }

  @Post('invoices/:id/cancel')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelSchema)) body: z.infer<typeof CancelSchema>) {
    return this.invoices.cancel(ctx, id, body.date);
  }
}
