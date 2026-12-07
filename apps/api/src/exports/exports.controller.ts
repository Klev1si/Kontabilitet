import { Controller, Get, Param, ParseUUIDPipe, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { ExportsService, type ExportFormat } from './exports.service';
import type { TableDoc } from './table-doc';

const Format = z.object({ format: z.enum(['xlsx', 'pdf'], 'Formati është xlsx ose pdf') });
const Range = Format.extend({ from: z.iso.date(), to: z.iso.date() });
const OptRange = Format.extend({ from: z.iso.date().optional(), to: z.iso.date().optional() });
const AtDate = Format.extend({ date: z.iso.date() });
const Kind = z.enum(['sales', 'purchase']);
const Month = Format.extend({ year: z.coerce.number().int().min(2019).max(2100), month: z.coerce.number().int().min(1).max(12) });
const Year = Format.extend({ year: z.coerce.number().int().min(2019).max(2100) });

/**
 * Shkarkimi i raporteve si Excel (.xlsx) ose PDF: GET /businesses/:id/exports/<raporti>?format=xlsx|pdf&...
 * Parametrat e tjerë janë të njëjtë me ato të raportit në ekran.
 */
@Controller('businesses/:businessId/exports')
@UseGuards(BusinessGuard)
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  private async send(res: Response, doc: Promise<TableDoc>, format: ExportFormat) {
    const f = await this.exports.render(await doc, format);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(f.body);
  }

  @Get('trial-balance')
  @RequirePermission('reports.read')
  trialBalance(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(OptRange)) q: z.infer<typeof OptRange>, @Res() res: Response) {
    return this.send(res, this.exports.trialBalance(ctx, q.from, q.to), q.format);
  }

  @Get('income-statement')
  @RequirePermission('reports.read')
  income(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Range.extend({ compare: z.enum(['0', '1']).optional() }))) q: z.infer<typeof Range> & { compare?: '0' | '1' }, @Res() res: Response) {
    return this.send(res, this.exports.incomeStatement(ctx, q.from, q.to, q.compare === '1'), q.format);
  }

  @Get('cash-flow')
  @RequirePermission('reports.read')
  cashFlow(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Range)) q: z.infer<typeof Range>, @Res() res: Response) {
    return this.send(res, this.exports.cashFlow(ctx, q.from, q.to), q.format);
  }

  @Get('equity-changes')
  @RequirePermission('reports.read')
  equityChanges(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Range)) q: z.infer<typeof Range>, @Res() res: Response) {
    return this.send(res, this.exports.equityChanges(ctx, q.from, q.to), q.format);
  }

  @Get('balance-sheet')
  @RequirePermission('reports.read')
  balanceSheet(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(AtDate)) q: z.infer<typeof AtDate>, @Res() res: Response) {
    return this.send(res, this.exports.balanceSheet(ctx, q.date), q.format);
  }

  @Get('accounts/:accountId/ledger')
  @RequirePermission('reports.read')
  ledger(@Ctx() ctx: BusinessContext, @Param('accountId', ParseUUIDPipe) accountId: string, @Query(new ZodPipe(Range)) q: z.infer<typeof Range>, @Res() res: Response) {
    return this.send(res, this.exports.accountLedger(ctx, accountId, q.from, q.to), q.format);
  }

  @Get('partners/:partnerId/statement')
  @RequirePermission('reports.read')
  partner(
    @Ctx() ctx: BusinessContext,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Query(new ZodPipe(Range.extend({ kind: Kind }))) q: z.infer<typeof Range> & { kind: z.infer<typeof Kind> },
    @Res() res: Response,
  ) {
    return this.send(res, this.exports.partnerStatement(ctx, partnerId, q.kind, q.from, q.to), q.format);
  }

  @Get('aging')
  @RequirePermission('reports.read')
  aging(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(AtDate.extend({ kind: Kind }))) q: z.infer<typeof AtDate> & { kind: z.infer<typeof Kind> }, @Res() res: Response) {
    return this.send(res, this.exports.aging(ctx, q.kind, q.date), q.format);
  }

  @Get('vat')
  @RequirePermission('reports.read')
  vat(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Month)) q: z.infer<typeof Month>, @Res() res: Response) {
    return this.send(res, this.exports.vatPeriod(ctx, q.year, q.month), q.format);
  }

  @Get('vat-form')
  @RequirePermission('reports.read')
  vatForm(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Month)) q: z.infer<typeof Month>, @Res() res: Response) {
    return this.send(res, this.exports.vatForm(ctx, q.year, q.month), q.format);
  }

  @Get('assets')
  @RequirePermission('assets.read')
  assets(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Format)) q: z.infer<typeof Format>, @Res() res: Response) {
    return this.send(res, this.exports.assetRegister(ctx), q.format);
  }

  @Get('assets/tax')
  @RequirePermission('assets.read')
  assetTax(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Year)) q: z.infer<typeof Year>, @Res() res: Response) {
    return this.send(res, this.exports.assetTax(ctx, q.year), q.format);
  }
}
