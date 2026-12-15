import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import {
  CancelSchema, InvoiceListQuery, InvoiceSchema, InvoicesService, PartnerSchema, UpdateInvoiceSchema,
  type InvoiceInput, type PartnerInput, type UpdateInvoiceInput,
} from './invoices.service';

const PartnerQuery = z.object({ kind: z.enum(['customer', 'supplier']).optional() });
const DateRange = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });
const PartnerPatch = PartnerSchema.partial();

@Controller('businesses/:businessId')
@UseGuards(BusinessGuard)
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get('partners')
  @RequirePermission('invoices.read')
  partners(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(PartnerQuery)) q: z.infer<typeof PartnerQuery>) {
    return this.invoices.listPartners(ctx, q.kind);
  }

  @Post('partners')
  @RequirePermission('partners.manage')
  createPartner(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(PartnerSchema)) body: PartnerInput) {
    return this.invoices.createPartner(ctx, body);
  }

  @Patch('partners/:id')
  @RequirePermission('partners.manage')
  updatePartner(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(PartnerPatch)) body: Partial<PartnerInput>) {
    return this.invoices.updatePartner(ctx, id, body);
  }

  @Get('invoices')
  @RequirePermission('invoices.read')
  list(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(InvoiceListQuery)) q: z.infer<typeof InvoiceListQuery>) {
    return this.invoices.list(ctx, q);
  }

  @Get('invoices/:id')
  @RequirePermission('invoices.read')
  get(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.get(ctx, id);
  }

  @Post('invoices')
  @RequirePermission('invoices.create')
  create(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(InvoiceSchema)) body: InvoiceInput) {
    if (body.issue && !ctx.permissions.includes('invoices.issue')) body.issue = false;
    return this.invoices.create(ctx, body);
  }

  @Put('invoices/:id')
  @RequirePermission('invoices.create')
  update(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(UpdateInvoiceSchema)) body: UpdateInvoiceInput) {
    if (body.issue && !ctx.permissions.includes('invoices.issue')) body.issue = false;
    return this.invoices.update(ctx, id, body);
  }

  @Delete('invoices/:id')
  @HttpCode(204)
  @RequirePermission('invoices.create')
  remove(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.deleteDraft(ctx, id);
  }

  @Post('invoices/:id/issue')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  issue(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.issue(ctx, id);
  }

  @Post('invoices/:id/cancel')
  @HttpCode(200)
  @RequirePermission('invoices.cancel')
  cancel(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(CancelSchema)) body: z.infer<typeof CancelSchema>) {
    return this.invoices.cancel(ctx, id, body);
  }

  @Post('invoices/:id/fiscalize')
  @HttpCode(200)
  @RequirePermission('invoices.issue')
  fiscalize(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.fiscalize(ctx, id);
  }

  @Get('reports/vat')
  @RequirePermission('reports.read')
  vat(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(DateRange)) q: z.infer<typeof DateRange>) {
    return this.invoices.vatReport(ctx, q.from, q.to);
  }
}
